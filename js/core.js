/*
 * 猫猫数独 · 核心引擎
 * ---------------------------------------------------------------------------
 * 玩法与关卡生成逻辑参考《猫猫数独.xlsx》中的
 * “猫猫方块：颜色区域设计规则”。
 *
 * 硬规则：
 *   1. 每行、每列、每个颜色区域恰好 1 只动物
 *   2. 动物之间不能上下左右或斜向接触
 *   3. 每个区域连通，不能是单格，也不能恰好等于整行 / 整列
 *   4. 求解器验证关卡有且只有 1 个解
 *
 * 生成流水线：
 *   ① 生成互不接触的 N 皇后式解
 *   ② 以解为种子，用少量 2 格小区域作为 guard，并让一个主区域优先扩张
 *   ③ 对局面做“保唯一解”的边界重排：把小区域扩大、降低区域面积方差
 *   ④ 统计钥匙 / 初始可推格、校验所有区域约束
 *
 * 本文件不依赖 DOM，浏览器与 Node.js 均可直接加载。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.AnimalSudokuCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DIRECTIONS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  const DIFFICULTIES = {
    easy: {
      key: "easy",
      label: "简单",
      sizes: [6, 7, 8],
      keyRange: [2, 3],
      keyTarget: [2, 3],
      hearts: 2,
      seconds: 360,
      hints: 5,
      finds: 3,
      autos: 3,
    },
    medium: {
      key: "medium",
      label: "中等",
      sizes: [9, 10],
      keyRange: [1, 2],
      keyTarget: [1, 2],
      hearts: 2,
      seconds: 280,
      hints: 4,
      finds: 3,
      autos: 3,
    },
    hard: {
      key: "hard",
      label: "困难",
      sizes: [11, 12, 13],
      // 设计表里困难目标为 1 把钥匙；12–13 阶为了保持唯一解与生成速度，
      // 允许在极少数局面保留第二把 2–3 格小钥匙。
      keyRange: [1, 2],
      keyTarget: [1, 1],
      hearts: 2,
      seconds: 206,
      hints: 3,
      finds: 3,
      autos: 3,
    },
  };

  // 13 种区分度较高的区域色。N=13 时正好全部用上。
  const REGION_COLORS = [
    "#ffc83d",
    "#f4803a",
    "#e84f52",
    "#e5518a",
    "#b261dd",
    "#786be8",
    "#4b7de8",
    "#38a8e0",
    "#2cb9b0",
    "#3fbf7f",
    "#8dcf45",
    "#8f6b4e",
    "#93a7b8",
  ];

  const REGION_PATTERNS = [
    "none",
    "dots",
    "diagonal",
    "grid",
    "cross",
    "stripes",
    "diamonds",
    "rings",
    "waves",
    "triangles",
    "plus",
    "circles",
    "checks",
  ];

  // ---------------------------------------------------------------------------
  // 可复现随机数
  // ---------------------------------------------------------------------------

  function hashString(input) {
    let h = 2166136261;
    const text = String(input);
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createRng(seed) {
    let state = (seed >>> 0) || 1;
    return function rng() {
      state |= 0;
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomInt(rng, max) {
    return Math.floor(rng() * max);
  }

  function shuffle(array, rng) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = randomInt(rng, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------

  function makeMatrix(n, value) {
    return Array.from({ length: n }, function () {
      return Array.from({ length: n }, function () {
        return typeof value === "function" ? value() : value;
      });
    });
  }

  function cloneMatrix(matrix) {
    return matrix.map(function (row) {
      return row.slice();
    });
  }

  function cellKey(r, c) {
    return r + "," + c;
  }

  function neighbors4(r, c, n) {
    const out = [];
    for (let i = 0; i < 4; i += 1) {
      const nr = r + DIRECTIONS[i][0];
      const nc = c + DIRECTIONS[i][1];
      if (nr >= 0 && nr < n && nc >= 0 && nc < n) out.push([nr, nc]);
    }
    return out;
  }

  function neighbors8(r, c, n) {
    const out = [];
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) out.push([nr, nc]);
      }
    }
    return out;
  }

  function regionCells(regions, n) {
    const groups = Array.from({ length: n }, function () {
      return [];
    });
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const g = regions[r][c];
        if (g >= 0 && g < n) groups[g].push([r, c]);
      }
    }
    return groups;
  }

  // ---------------------------------------------------------------------------
  // 求解器：统计解的个数，不依赖生成时留下的答案
  // ---------------------------------------------------------------------------

  /**
   * 统计区域布局的解数。
   * 约束：每行 / 每列 / 每个区域恰好 1 个动物，动物八向不接触。
   * 使用 MRV 回溯；limit 通常传 2，用来证明唯一性。
   */
  function countSolutions(regions, n, options) {
    const opts = options || {};
    const limit = opts.limit === undefined ? 2 : opts.limit;
    const maxNodes = opts.maxNodes || 60000;
    const allCols = (1 << n) - 1;
    const placement = new Array(n).fill(-1);
    let count = 0;
    let nodes = 0;
    let capped = false;

    function rowCandidates(r, rowsMask, colsMask, regsMask) {
      let cols = allCols & ~colsMask;
      const out = [];
      while (cols) {
        const bit = cols & -cols;
        cols ^= bit;
        let c = 0;
        let value = bit;
        while (value > 1) {
          value >>= 1;
          c += 1;
        }
        const g = regions[r][c];
        if (regsMask & (1 << g)) continue;
        if (r > 0 && !(rowsMask & (1 << (r - 1)))) {
          if (Math.abs(placement[r - 1] - c) <= 1) continue;
        }
        if (r + 1 < n && !(rowsMask & (1 << (r + 1)))) {
          if (Math.abs(placement[r + 1] - c) <= 1) continue;
        }
        out.push(c);
      }
      return out;
    }

    function forwardCheck(rowsMask, colsMask, regsMask) {
      for (let r = 0; r < n; r += 1) {
        if (rowsMask & (1 << r)) {
          if (rowCandidates(r, rowsMask, colsMask, regsMask).length === 0) return false;
        }
      }
      for (let c = 0; c < n; c += 1) {
        if (colsMask & (1 << c)) continue;
        let possible = false;
        for (let r = 0; r < n; r += 1) {
          if (!(rowsMask & (1 << r))) continue;
          const g = regions[r][c];
          if (!(regsMask & (1 << g))) {
            possible = true;
            break;
          }
        }
        if (!possible) return false;
      }
      for (let g = 0; g < n; g += 1) {
        if (regsMask & (1 << g)) continue;
        let possible = false;
        for (let r = 0; r < n && !possible; r += 1) {
          if (!(rowsMask & (1 << r))) continue;
          for (let c = 0; c < n; c += 1) {
            if (regions[r][c] === g && !(colsMask & (1 << c))) {
              possible = true;
              break;
            }
          }
        }
        if (!possible) return false;
      }
      return true;
    }

    function search(rowsMask, colsMask, regsMask, depth) {
      if (count >= limit || capped) return;
      nodes += 1;
      if (nodes > maxNodes) {
        capped = true;
        return;
      }
      if (depth === n) {
        count += 1;
        return;
      }
      if (!forwardCheck(rowsMask, colsMask, regsMask)) return;

      let bestRow = -1;
      let best = null;
      for (let r = 0; r < n; r += 1) {
        if (!(rowsMask & (1 << r))) continue;
        const candidates = rowCandidates(r, rowsMask, colsMask, regsMask);
        if (candidates.length === 0) return;
        if (best === null || candidates.length < best.length) {
          best = candidates;
          bestRow = r;
          if (candidates.length === 1) break;
        }
      }

      for (let i = 0; i < best.length; i += 1) {
        if (count >= limit || capped) return;
        const c = best[i];
        const g = regions[bestRow][c];
        placement[bestRow] = c;
        search(
          rowsMask & ~(1 << bestRow),
          colsMask | (1 << c),
          regsMask | (1 << g),
          depth + 1
        );
        placement[bestRow] = -1;
      }
    }

    search((1 << n) - 1, 0, 0, 0);
    return { count: count, capped: capped, nodes: nodes };
  }

  function isUnique(regions, n, maxNodes) {
    const result = countSolutions(regions, n, {
      limit: 2,
      maxNodes: maxNodes || 60000,
    });
    return result.count === 1 && !result.capped;
  }

  // ---------------------------------------------------------------------------
  // 步骤 ①：随机生成一个合法解
  // ---------------------------------------------------------------------------

  function randomSolution(rng, n) {
    const placement = new Array(n).fill(-1);
    const used = new Array(n).fill(false);
    let nodes = 0;

    function dfs(row) {
      if (row === n) return true;
      nodes += 1;
      if (nodes > 120000) return false;
      const columns = shuffle(
        Array.from({ length: n }, function (_, i) {
          return i;
        }),
        rng
      );
      for (let i = 0; i < columns.length; i += 1) {
        const c = columns[i];
        if (used[c]) continue;
        if (row > 0 && Math.abs(c - placement[row - 1]) <= 1) continue;
        placement[row] = c;
        used[c] = true;
        if (dfs(row + 1)) return true;
        used[c] = false;
        placement[row] = -1;
      }
      return false;
    }

    return dfs(0) ? placement : null;
  }

  // ---------------------------------------------------------------------------
  // 步骤 ②：以解为种子构造连通区域
  // ---------------------------------------------------------------------------

  function guardCountFor(n) {
    return Math.max(2, n - 3);
  }

  /**
   * 构造一个连通、每个区域含一个种子的候选布局。
   * guardCount 个区域保持 2 格，作为“小区域”；其余区域中随机指定一个
   * 优先扩张的主区域，用来打破过度均匀的区域分布。
   */
  function buildBasePuzzle(rng, n, solution, guardCount) {
    const regions = makeMatrix(n, -1);
    const sizes = new Array(n).fill(0);
    const ids = shuffle(
      Array.from({ length: n }, function (_, i) {
        return i;
      }),
      rng
    );
    const guardCountSafe = Math.min(guardCount, n - 1);
    const guardIds = ids.slice(0, guardCountSafe);
    const guardSet = new Set(guardIds);
    const dominant = ids[guardCountSafe];

    for (let r = 0; r < n; r += 1) {
      regions[r][solution[r]] = r;
      sizes[r] = 1;
    }

    // 每个 guard 先长一格，形成 2 格小区域。小区域仍然是“钥匙”。
    for (let i = 0; i < guardIds.length; i += 1) {
      const g = guardIds[i];
      const seedR = g;
      const seedC = solution[g];
      const options = neighbors4(seedR, seedC, n).filter(function (cell) {
        return regions[cell[0]][cell[1]] === -1;
      });
      if (options.length === 0) return null;
      const cell = options[randomInt(rng, options.length)];
      regions[cell[0]][cell[1]] = g;
      sizes[g] += 1;
    }

    let remaining = n * n;
    for (let r = 0; r < n; r += 1) {
      remaining -= sizes[r];
    }

    let steps = 0;
    while (remaining > 0) {
      steps += 1;
      if (steps > n * n * 4) return null;

      const frontier = [];
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (regions[r][c] !== -1) continue;
          const adjacent = [];
          const ns = neighbors4(r, c, n);
          for (let i = 0; i < ns.length; i += 1) {
            const id = regions[ns[i][0]][ns[i][1]];
            if (id < 0) continue;
            if (guardSet.has(id) && sizes[id] >= 2) continue;
            if (adjacent.indexOf(id) === -1) adjacent.push(id);
          }
          if (adjacent.length > 0) frontier.push({ r: r, c: c, adjacent: adjacent });
        }
      }
      if (frontier.length === 0) return null;

      const cell = frontier[randomInt(rng, frontier.length)];
      const canGrowDominant =
        dominant !== undefined &&
        cell.adjacent.indexOf(dominant) !== -1 &&
        sizes[dominant] < n * 2 &&
        rng() < 0.7;

      let chosen;
      if (canGrowDominant) {
        chosen = dominant;
      } else {
        let smallest = Infinity;
        for (let i = 0; i < cell.adjacent.length; i += 1) {
          smallest = Math.min(smallest, sizes[cell.adjacent[i]]);
        }
        const pool = cell.adjacent.filter(function (id) {
          return sizes[id] === smallest;
        });
        chosen = pool[randomInt(rng, pool.length)];
      }
      regions[cell.r][cell.c] = chosen;
      sizes[chosen] += 1;
      remaining -= 1;
    }

    if (
      sizes.some(function (size) {
        return size < 2;
      })
    ) {
      return null;
    }
    if (!validateRegions(regions, n, sizes).ok) return null;
    if (!isUnique(regions, n, 50000)) return null;

    return { regions: regions, sizes: sizes, guardIds: guardIds };
  }

  // ---------------------------------------------------------------------------
  // 步骤 ③：区域重排（只在保持唯一解时接受变更）
  // ---------------------------------------------------------------------------

  function regionConnected(regions, n, g, groups) {
    const cells = groups ? groups[g] : regionCells(regions, n)[g];
    if (!cells || cells.length === 0) return false;
    const seen = new Set([cellKey(cells[0][0], cells[0][1])]);
    const queue = [cells[0]];
    while (queue.length) {
      const cell = queue.shift();
      const ns = neighbors4(cell[0], cell[1], n);
      for (let i = 0; i < ns.length; i += 1) {
        if (regions[ns[i][0]][ns[i][1]] !== g) continue;
        const key = cellKey(ns[i][0], ns[i][1]);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push(ns[i]);
      }
    }
    return seen.size === cells.length;
  }

  /**
   * 把一个格子从 donor 划给 recipient。
   * 只有连通性、区域形状和唯一解全部保持时才接受。
   */
  function tryMoveCell(regions, sizes, solution, n, recipient, donor, r, c, minDonorSize) {
    if (recipient === donor) return false;
    if (solution[r] === c) return false;
    if (regions[r][c] !== donor) return false;
    if (sizes[donor] - 1 < minDonorSize) return false;

    regions[r][c] = recipient;
    sizes[recipient] += 1;
    sizes[donor] -= 1;

    let ok = sizes[donor] >= 2;
    if (ok) {
      const groups = regionCells(regions, n);
      ok =
        regionConnected(regions, n, recipient, groups) &&
        regionConnected(regions, n, donor, groups);
    }
    if (ok) ok = validateRegions(regions, n, sizes).ok;
    // 边界重排只是启发式步骤：移动后若 1500 个节点内仍无法证明唯一，
    // 直接放弃这次移动并尝试其他候选，避免为少数困难局面阻塞整个生成。
    if (ok) ok = isUnique(regions, n, 1500);

    if (!ok) {
      regions[r][c] = donor;
      sizes[recipient] -= 1;
      sizes[donor] += 1;
      return false;
    }
    return true;
  }

  function boundaryCandidates(regions, sizes, solution, n, recipient, minDonorSize) {
    const out = [];
    const seen = new Set();
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (regions[r][c] !== recipient) continue;
        const ns = neighbors4(r, c, n);
        for (let i = 0; i < ns.length; i += 1) {
          const nr = ns[i][0];
          const nc = ns[i][1];
          const donor = regions[nr][nc];
          if (donor === recipient) continue;
          if (solution[nr] === nc) continue;
          if (sizes[donor] - 1 < minDonorSize) continue;
          const key = cellKey(nr, nc);
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ r: nr, c: nc, donor: donor });
        }
      }
    }
    out.sort(function (a, b) {
      return sizes[b.donor] - sizes[a.donor];
    });
    return out;
  }

  function growRegion(regions, sizes, solution, n, g, target, minDonorSize) {
    let guard = 0;
    while (sizes[g] < target && guard < n * n) {
      guard += 1;
      const candidates = boundaryCandidates(regions, sizes, solution, n, g, minDonorSize);
      if (candidates.length === 0) break;
      // 优先从最大的区域借地。
      const top = candidates.slice(0, Math.min(candidates.length, 8));
      let moved = false;
      for (let i = 0; i < top.length; i += 1) {
        const cand = top[i];
        if (
          tryMoveCell(
            regions,
            sizes,
            solution,
            n,
            g,
            cand.donor,
            cand.r,
            cand.c,
            minDonorSize
          )
        ) {
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
  }

  function chooseProtectedKeys(guardIds, rng, targetCount) {
    return new Set(shuffle(guardIds, rng).slice(0, Math.min(targetCount, guardIds.length)));
  }

  /**
   * 重排区域：
   *   1. 保留 targetKeys 个小区域钥匙，其余小区域扩大到 4 格以上；
   *   2. 在保持唯一解的前提下，把偏小的区域继续扩大，降低面积方差。
   */
  function rebalanceRegions(base, solution, n, rng, targetKeys) {
    const regions = base.regions;
    const sizes = base.sizes;
    const protectedKeys = chooseProtectedKeys(base.guardIds, rng, targetKeys);
    const protectedSet = new Set(protectedKeys);
    const donorFloor = 4;

    // 第一阶段：清除多余的小区域，让它们不再是“钥匙”。
    const growOrder = shuffle(
      Array.from({ length: n }, function (_, i) {
        return i;
      }),
      rng
    );
    for (let i = 0; i < growOrder.length; i += 1) {
      const g = growOrder[i];
      if (protectedSet.has(g)) continue;
      if (sizes[g] < 4) {
        growRegion(regions, sizes, solution, n, g, 4, donorFloor);
      }
    }
    // 若某个小区域无法在保持唯一解的前提下扩大，它会保留为额外汇总钥匙，
    // 由最终调用方结合难度区间决定是否接受。

    // 12–13 阶棋盘继续扩展区域会显著增加唯一性证明开销，这里只完成“清除
    // 多余钥匙”阶段；11 阶困难关会继续把区域扩到 6 格，简单 / 中等则向
    // 0.75N 靠拢，让区域大小更均衡。
    if (n > 11) return protectedKeys;
    const balanceTarget = n === 11 ? 6 : Math.max(4, Math.round(n * 0.75));
    const regionsBySize = function () {
      return Array.from({ length: n }, function (_, i) {
        return i;
      }).sort(function (a, b) {
        return sizes[a] - sizes[b];
      });
    };
    let guard = 0;
    while (guard < n * n * 2) {
      guard += 1;
      const order = regionsBySize();
      let moved = false;
      for (let i = 0; i < order.length; i += 1) {
        const g = order[i];
        if (protectedSet.has(g)) continue;
        if (sizes[g] >= balanceTarget) continue;
        const before = sizes[g];
        growRegion(regions, sizes, solution, n, g, balanceTarget, donorFloor);
        if (sizes[g] > before) {
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }

    return protectedKeys;
  }

  // ---------------------------------------------------------------------------
  // 形状 / 规则校验
  // ---------------------------------------------------------------------------

  function validateRegions(regions, n, sizes) {
    const reasons = [];
    if (!Array.isArray(regions) || regions.length !== n) {
      return { ok: false, reasons: ["bad-shape"] };
    }
    for (let r = 0; r < n; r += 1) {
      if (!Array.isArray(regions[r]) || regions[r].length !== n) {
        return { ok: false, reasons: ["bad-shape"] };
      }
      for (let c = 0; c < n; c += 1) {
        const g = regions[r][c];
        if (!Number.isInteger(g) || g < 0 || g >= n) {
          return { ok: false, reasons: ["unassigned-cell"] };
        }
      }
    }

    const groups = regionCells(regions, n);
    for (let g = 0; g < n; g += 1) {
      if (groups[g].length === 0) reasons.push("empty-region");
      if (groups[g].length === 1) reasons.push("single-cell");
    }
    if (reasons.length) return { ok: false, reasons: reasons };

    if (!regionConnected(regions, n, 0, groups)) reasons.push("disconnected");
    for (let g = 1; g < n; g += 1) {
      if (!regionConnected(regions, n, g, groups)) {
        reasons.push("disconnected");
        break;
      }
    }
    if (reasons.length) return { ok: false, reasons: reasons };

    for (let g = 0; g < n; g += 1) {
      const cells = groups[g];
      const size = cells.length;
      // H3 禁止的是“恰好等于一整行/整列”。包含整行 + 溢出的锁行区域
      // 反而是设计表鼓励的强钥匙，因此这里只在区域大小正好为 N 时判定。
      if (size === n && exactRowOrCol(regions, n, g)) {
        reasons.push("full-line");
        break;
      }
      let minR = n;
      let maxR = -1;
      let minC = n;
      let maxC = -1;
      for (let i = 0; i < cells.length; i += 1) {
        minR = Math.min(minR, cells[i][0]);
        maxR = Math.max(maxR, cells[i][0]);
        minC = Math.min(minC, cells[i][1]);
        maxC = Math.max(maxC, cells[i][1]);
      }
      if (size > 3 && (maxR === minR || maxC === minC)) {
        reasons.push("corridor");
        break;
      }
    }

    return {
      ok: reasons.length === 0,
      reasons: Array.from(new Set(reasons)),
    };
  }

  function exactRowOrCol(regions, n, g) {
    for (let r = 0; r < n; r += 1) {
      let all = true;
      for (let c = 0; c < n; c += 1) {
        if (regions[r][c] !== g) {
          all = false;
          break;
        }
      }
      if (all) return { type: "row", index: r };
    }
    for (let c = 0; c < n; c += 1) {
      let all = true;
      for (let r = 0; r < n; r += 1) {
        if (regions[r][c] !== g) {
          all = false;
          break;
        }
      }
      if (all) return { type: "col", index: c };
    }
    return null;
  }

  function hasHole(regions, n, g) {
    const cells = regionCells(regions, n)[g];
    let minR = n;
    let maxR = -1;
    let minC = n;
    let maxC = -1;
    for (let i = 0; i < cells.length; i += 1) {
      minR = Math.min(minR, cells[i][0]);
      maxR = Math.max(maxR, cells[i][0]);
      minC = Math.min(minC, cells[i][1]);
      maxC = Math.max(maxC, cells[i][1]);
    }
    if (maxR - minR < 2 || maxC - minC < 2) return false;

    const seen = new Set();
    const queue = [];
    function add(r, c) {
      if (regions[r][c] === g) return;
      const key = cellKey(r, c);
      if (seen.has(key)) return;
      seen.add(key);
      queue.push([r, c]);
    }
    for (let r = minR; r <= maxR; r += 1) {
      add(r, minC);
      add(r, maxC);
    }
    for (let c = minC; c <= maxC; c += 1) {
      add(minR, c);
      add(maxR, c);
    }
    while (queue.length) {
      const cell = queue.shift();
      const ns = neighbors4(cell[0], cell[1], n);
      for (let i = 0; i < ns.length; i += 1) {
        const nr = ns[i][0];
        const nc = ns[i][1];
        if (nr < minR || nr > maxR || nc < minC || nc > maxC) continue;
        if (regions[nr][nc] === g) continue;
        const key = cellKey(nr, nc);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push([nr, nc]);
      }
    }
    for (let r = minR; r <= maxR; r += 1) {
      for (let c = minC; c <= maxC; c += 1) {
        if (regions[r][c] === g) continue;
        if (!seen.has(cellKey(r, c))) return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 钥匙识别
  // ---------------------------------------------------------------------------

  function detectKeys(regions, n, sizes) {
    const groups = regionCells(regions, n);
    const keys = [];
    for (let g = 0; g < n; g += 1) {
      const size = groups[g].length;
      if (size >= 2 && size <= 3) {
        keys.push({ region: g, type: "small", size: size });
        continue;
      }
      if (size > n) {
        const full = exactRowOrCol(regions, n, g);
        if (full && full.type === "row") {
          keys.push({ region: g, type: "lockRow", line: full.index, size: size });
          continue;
        }
        if (full && full.type === "col") {
          keys.push({ region: g, type: "lockCol", line: full.index, size: size });
          continue;
        }
      }
    }
    const small = keys.filter(function (k) {
      return k.type === "small";
    });
    const locks = keys.filter(function (k) {
      return k.type !== "small";
    });
    return locks.concat(small);
  }

  // ---------------------------------------------------------------------------
  // 人类式基础推理（用于初始可推格统计与“查找”）
  // ---------------------------------------------------------------------------

  /**
   * 状态：0 未知，1 动物，2 已排除。
   * 规则：
   *   - 一个单元里有动物 → 其余格全排除
   *   - 一个单元只有一个候选 → 放动物
   *   - 单元 A 的全部候选落在单元 B 内 → B 中不属于 A 的格可排除
   *     （A / B 可为行、列、区域两两组合）
   *   - 新放动物后，八邻域排除
   */
  function propagateLogic(regions, n, initial) {
    const board = makeMatrix(n, 0);
    if (initial) {
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (initial[r][c] === 1 || initial[r][c] === 2) {
            board[r][c] = initial[r][c];
          }
        }
      }
    }

    let changed = true;
    let steps = 0;
    let contradiction = false;
    const placements = [];
    const eliminationGroups = [];

    function eliminate(r, c, group) {
      if (board[r][c] !== 0) return false;
      board[r][c] = 2;
      changed = true;
      steps += 1;
      if (group) {
        if (!group.cells) {
          group.cells = [];
          eliminationGroups.push(group);
        }
        group.cells.push({ r: r, c: c });
      }
      return true;
    }

    function place(r, c) {
      if (board[r][c] === 1) return false;
      if (board[r][c] === 2) {
        contradiction = true;
        return false;
      }
      board[r][c] = 1;
      changed = true;
      steps += 1;
      return true;
    }

    function buildUnits() {
      const out = [];
      for (let r = 0; r < n; r += 1) {
        const cells = [];
        for (let c = 0; c < n; c += 1) cells.push([r, c]);
        out.push({ kind: "row", index: r, cells: cells });
      }
      for (let c = 0; c < n; c += 1) {
        const cells = [];
        for (let r = 0; r < n; r += 1) cells.push([r, c]);
        out.push({ kind: "col", index: c, cells: cells });
      }
      const groups = regionCells(regions, n);
      for (let g = 0; g < n; g += 1) {
        out.push({ kind: "region", index: g, cells: groups[g] });
      }
      return out;
    }

    function candidateUnitsList(units, boardState) {
      const result = [];
      for (let i = 0; i < units.length; i += 1) {
        const unit = units[i];
        let hasAnimal = false;
        const candidates = [];
        for (let j = 0; j < unit.cells.length; j += 1) {
          const r = unit.cells[j][0];
          const c = unit.cells[j][1];
          if (boardState[r][c] === 1) {
            hasAnimal = true;
            break;
          }
          if (boardState[r][c] === 0) candidates.push([r, c]);
        }
        result.push(hasAnimal ? null : candidates);
      }
      return result;
    }

    function candidatesInside(candidates, unitCells) {
      for (let i = 0; i < candidates.length; i += 1) {
        let found = false;
        for (let j = 0; j < unitCells.length; j += 1) {
          if (unitCells[j][0] === candidates[i][0] && unitCells[j][1] === candidates[i][1]) {
            found = true;
            break;
          }
        }
        if (!found) return false;
      }
      return true;
    }

    let outerGuard = 0;
    while (changed && outerGuard < n * n * 4) {
      changed = false;
      outerGuard += 1;

      let units = buildUnits();
      for (let u = 0; u < units.length; u += 1) {
        const unit = units[u];
        let unknown = [];
        let hasAnimal = false;
        for (let i = 0; i < unit.cells.length; i += 1) {
          const r = unit.cells[i][0];
          const c = unit.cells[i][1];
          if (board[r][c] === 1) {
            hasAnimal = true;
          } else if (board[r][c] === 0) {
            unknown.push([r, c]);
          }
        }
        if (hasAnimal) {
          const group = {
            type: "unit-has-animal",
            unitKind: unit.kind,
            unitIndex: unit.index,
          };
          for (let i = 0; i < unknown.length; i += 1) {
            eliminate(unknown[i][0], unknown[i][1], group);
          }
          continue;
        }
        if (unknown.length === 0) {
          contradiction = true;
          continue;
        }
        if (unknown.length === 1) {
          placements.push({
            r: unknown[0][0],
            c: unknown[0][1],
            unitKind: unit.kind,
          });
          place(unknown[0][0], unknown[0][1]);
        }
      }
      if (contradiction) break;

      // 单元 A 的全部候选都在单元 B 内 → B 的其余格可排除。
      units = buildUnits();
      const candidateLists = candidateUnitsList(units, board);
      for (let a = 0; a < units.length; a += 1) {
        const candA = candidateLists[a];
        if (!candA || candA.length === 0) continue;
        for (let b = 0; b < units.length; b += 1) {
          if (a === b) continue;
          if (units[a].kind === units[b].kind) continue;
          if (!candidatesInside(candA, units[b].cells)) continue;
          const group = {
            type: "subset",
            aKind: units[a].kind,
            aIndex: units[a].index,
            bKind: units[b].kind,
            bIndex: units[b].index,
            aCandidates: candA.length,
          };
          for (let j = 0; j < units[b].cells.length; j += 1) {
            const r = units[b].cells[j][0];
            const c = units[b].cells[j][1];
            if (board[r][c] !== 0) continue;
            let inA = false;
            for (let i = 0; i < units[a].cells.length; i += 1) {
              if (units[a].cells[i][0] === r && units[a].cells[i][1] === c) {
                inA = true;
                break;
              }
            }
            if (!inA) eliminate(r, c, group);
          }
        }
      }
      if (contradiction) break;

      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (board[r][c] !== 1) continue;
          const ns = neighbors8(r, c, n);
          const group = { type: "neighbor", animalR: r, animalC: c };
          for (let i = 0; i < ns.length; i += 1) {
            const nr = ns[i][0];
            const nc = ns[i][1];
            if (board[nr][nc] === 1) contradiction = true;
            else if (board[nr][nc] === 0) eliminate(nr, nc, group);
          }
        }
      }
    }

    return {
      board: board,
      steps: steps,
      placements: placements,
      eliminationGroups: eliminationGroups,
      contradiction: contradiction,
      solved:
        !contradiction &&
        board.every(function (row) {
          return row.every(function (value) {
            return value !== 0;
          });
        }),
    };
  }

  function computeMetrics(regions, n, sizes, difficulty) {
    const mean = n;
    let variance = 0;
    for (let g = 0; g < n; g += 1) {
      variance += (sizes[g] - mean) * (sizes[g] - mean);
    }
    variance /= n;
    let holes = 0;
    for (let g = 0; g < n; g += 1) {
      if (hasHole(regions, n, g)) holes += 1;
    }
    const logic = propagateLogic(regions, n, null);
    let known = 0;
    let stars = 0;
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (logic.board[r][c] !== 0) known += 1;
        if (logic.board[r][c] === 1) stars += 1;
      }
    }
    return {
      sizes: sizes.slice(),
      variance: Number(variance.toFixed(3)),
      initialKnown: known,
      initialStars: stars,
      initialSteps: logic.steps,
      logicSolved: logic.solved,
      holes: holes,
      difficulty: difficulty,
    };
  }

  // ---------------------------------------------------------------------------
  // 完整关卡生成
  // ---------------------------------------------------------------------------

  // 每 9 关换一次棋盘尺寸，让同一难度内的尺寸变化更平缓。
  // 例如困难 1–9 关为 11×11，10–18 关为 12×12，19–27 关为 13×13。
  const LEVELS_PER_SIZE_BLOCK = 9;

  // 简单难度的前 10 关是固定引导关卡：4×4 起步，逐步过渡到 6×6、7×7，
  // 第 10 关用一块 8×8 的图案关作为阶段毕业。后续关卡仍沿用 6/7/8 的
  // 尺寸循环，和原本的简单难度节奏衔接。
  const GUIDE_SIZES = [4, 4, 5, 5, 5, 6, 6, 6, 7, 8];

  function nForLevel(difficulty, level) {
    if (difficulty === "easy" && level >= 1 && level <= GUIDE_SIZES.length) {
      return GUIDE_SIZES[level - 1];
    }
    const cfg = DIFFICULTIES[difficulty] || DIFFICULTIES.easy;
    const safeLevel = Math.max(1, level);
    const block = Math.floor((safeLevel - 1) / LEVELS_PER_SIZE_BLOCK);
    return cfg.sizes[block % cfg.sizes.length];
  }

  function chooseTargetKeys(cfg, guardIds, rng) {
    const target = cfg.keyTarget || cfg.keyRange;
    const lo = target[0];
    const hi = Math.min(target[1], guardIds.length);
    const count = lo + randomInt(rng, Math.max(1, hi - lo + 1));
    return Math.min(hi, count);
  }

  function tryGenerateAttempt(difficulty, level, n, attemptSeed) {
    const cfg = DIFFICULTIES[difficulty];
    const rng = createRng(attemptSeed);
    const solution = randomSolution(rng, n);
    if (!solution) return null;

    const base = buildBasePuzzle(rng, n, solution, guardCountFor(n));
    if (!base) return null;

    const targetKeys = chooseTargetKeys(cfg, base.guardIds, rng);
    const protectedKeys = rebalanceRegions(base, solution, n, rng, targetKeys);
    if (!protectedKeys) return null;

    const regions = base.regions;
    const finalGroups = regionCells(regions, n);
    const sizes = finalGroups.map(function (cells) {
      return cells.length;
    });
    const validation = validateRegions(regions, n, sizes);
    if (!validation.ok) return null;

    // 重排过程中每一步都做过唯一解检查；这里做最终保险。
    const solve = countSolutions(regions, n, { limit: 2, maxNodes: 60000 });
    if (solve.capped || solve.count !== 1) return null;

    const keys = detectKeys(regions, n, sizes);
    if (keys.length < cfg.keyRange[0] || keys.length > cfg.keyRange[1]) return null;

    const metrics = computeMetrics(regions, n, sizes, difficulty);
    if (metrics.initialKnown < 1) return null;

    return {
      version: 1,
      difficulty: difficulty,
      difficultyLabel: cfg.label,
      level: level,
      n: n,
      regions: cloneMatrix(regions),
      solution: solution.slice(),
      sizes: sizes.slice(),
      keys: keys,
      solutionCount: 1,
      solveNodes: solve.nodes,
      metrics: metrics,
      seed: attemptSeed,
      meta: {
        hearts: cfg.hearts,
        seconds: cfg.seconds,
        hints: cfg.hints,
        finds: cfg.finds,
        autos: cfg.autos,
        guardCount: base.guardIds.length,
        protectedKeys: protectedKeys.size,
        keyCount: keys.length,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 180° 中心对称 / 螺旋区域图案
  // ---------------------------------------------------------------------------
  //
  // 让两个镜像位置上的格子同时分配给一对镜像区域，生成出来的布局在
  // 180° 旋转下完全对称。偶数阶会形成两条互相咬合的镜像大区域，视觉上像
  // 双螺旋；奇数阶保留一个中心大区域，形成中心对称图案。
  // 为了保持挑战性，仍然只留下两把钥匙，并用成对移动把多余的 guard 扩大。

  function mirrorCell(r, c, n) {
    return [n - 1 - r, n - 1 - c];
  }

  function randomSymmetricSolution(rng, n) {
    const half = Math.floor(n / 2);
    const middle = Math.floor(n / 2);
    const placement = new Array(n).fill(-1);
    const usedCols = new Array(n).fill(false);
    if (n % 2 === 1) {
      placement[middle] = middle;
      usedCols[middle] = true;
    }
    const candidates = [];
    for (let c = 0; c < n; c += 1) {
      if (n % 2 === 1 && c === middle) continue;
      candidates.push(c);
    }
    function adjacentRowsConflict() {
      for (let r = 0; r < n - 1; r += 1) {
        if (placement[r] < 0 || placement[r + 1] < 0) continue;
        if (Math.abs(placement[r] - placement[r + 1]) <= 1) return true;
      }
      return false;
    }
    function dfs(row) {
      if (row === half) return true;
      const mirrorRow = n - 1 - row;
      const order = shuffle(candidates, rng);
      for (let i = 0; i < order.length; i += 1) {
        const c = order[i];
        const mc = n - 1 - c;
        if (usedCols[c] || usedCols[mc]) continue;
        placement[row] = c;
        placement[mirrorRow] = mc;
        usedCols[c] = true;
        usedCols[mc] = true;
        if (!adjacentRowsConflict() && dfs(row + 1)) return true;
        placement[row] = -1;
        placement[mirrorRow] = -1;
        usedCols[c] = false;
        usedCols[mc] = false;
      }
      return false;
    }
    return dfs(0) ? placement : null;
  }

  function symmetricGuardPairCount(n) {
    return Math.max(1, Math.floor((n - 2) / 2));
  }

  function buildSymmetricBase(n, solution, guardPairCount, rng) {
    const regions = makeMatrix(n, -1);
    const sizes = new Array(n).fill(0);
    for (let r = 0; r < n; r += 1) {
      regions[r][solution[r]] = r;
      sizes[r] = 1;
    }

    const half = Math.floor(n / 2);
    const pairs = [];
    for (let g = 0; g < half; g += 1) pairs.push([g, n - 1 - g]);
    const chosenPairs = shuffle(pairs, rng).slice(
      0,
      Math.min(guardPairCount, pairs.length)
    );
    const guardSet = new Set();
    for (let i = 0; i < chosenPairs.length; i += 1) {
      guardSet.add(chosenPairs[i][0]);
      guardSet.add(chosenPairs[i][1]);
    }

    // 每个 guard 区域先长一格；镜像区域必须同时拿到镜像位置。
    for (let i = 0; i < chosenPairs.length; i += 1) {
      const a = chosenPairs[i][0];
      const b = chosenPairs[i][1];
      const options = neighbors4(a, solution[a], n).filter(function (cell) {
        if (regions[cell[0]][cell[1]] !== -1) return false;
        const mirror = mirrorCell(cell[0], cell[1], n);
        return regions[mirror[0]][mirror[1]] === -1;
      });
      if (options.length === 0) return null;
      const cell = options[randomInt(rng, options.length)];
      const mirror = mirrorCell(cell[0], cell[1], n);
      regions[cell[0]][cell[1]] = a;
      regions[mirror[0]][mirror[1]] = b;
      sizes[a] += 1;
      sizes[b] += 1;
    }

    const possiblePairs = [];
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const mirror = mirrorCell(r, c, n);
        if (r * n + c >= mirror[0] * n + mirror[1]) continue;
        possiblePairs.push({ r: r, c: c, mr: mirror[0], mc: mirror[1] });
      }
    }

    let steps = 0;
    while (true) {
      const remaining = possiblePairs.filter(function (pair) {
        return regions[pair.r][pair.c] === -1 || regions[pair.mr][pair.mc] === -1;
      });
      if (remaining.length === 0) break;
      steps += 1;
      if (steps > n * n * 3) return null;

      const frontier = [];
      for (let i = 0; i < remaining.length; i += 1) {
        const pair = remaining[i];
        if (regions[pair.r][pair.c] !== -1 || regions[pair.mr][pair.mc] !== -1) continue;
        const allowed = [];
        const around = neighbors4(pair.r, pair.c, n);
        for (let j = 0; j < around.length; j += 1) {
          const a = regions[around[j][0]][around[j][1]];
          if (a < 0 || guardSet.has(a)) continue;
          const b = n - 1 - a;
          if (guardSet.has(b)) continue;
          const mirrorAdjacent = neighbors4(pair.mr, pair.mc, n).some(function (cell) {
            return regions[cell[0]][cell[1]] === b;
          });
          if (!mirrorAdjacent) continue;
          if (allowed.indexOf(a) === -1) allowed.push(a);
        }
        if (allowed.length > 0) frontier.push({ pair: pair, allowed: allowed });
      }
      if (frontier.length === 0) return null;

      const chosen = frontier[randomInt(rng, frontier.length)];
      const a = chosen.allowed[randomInt(rng, chosen.allowed.length)];
      const b = n - 1 - a;
      regions[chosen.pair.r][chosen.pair.c] = a;
      regions[chosen.pair.mr][chosen.pair.mc] = b;
      if (a === b) {
        sizes[a] += 2;
      } else {
        sizes[a] += 1;
        sizes[b] += 1;
      }
    }

    if (
      sizes.some(function (size) {
        return size < 2;
      })
    ) {
      return null;
    }
    if (!validateRegions(regions, n, sizes).ok) return null;
    return { regions: regions, sizes: sizes, guardSet: guardSet, pairs: chosenPairs };
  }

  /**
   * 成对移动：x 从 donor 进入 recipient A，同时 x 的 180° 镜像从镜像 donor
   * 进入镜像 recipient B。任何一步都检查连通性、形状和唯一解。
   */
  function tryMoveSymmetricPair(
    regions,
    sizes,
    solution,
    n,
    recipient,
    r,
    c,
    minDonorSize
  ) {
    const mirrorRecipient = n - 1 - recipient;
    if (recipient === mirrorRecipient) return false;
    const donor = regions[r][c];
    if (donor === recipient || donor === mirrorRecipient) return false;
    if (solution[r] === c) return false;
    const mirror = mirrorCell(r, c, n);
    if (solution[mirror[0]] === mirror[1]) return false;
    const mirrorDonor = regions[mirror[0]][mirror[1]];
    if (mirrorDonor !== n - 1 - donor) return false;
    if (mirrorDonor === recipient || mirrorDonor === mirrorRecipient) return false;

    if (donor === mirrorDonor) {
      if (sizes[donor] - 2 < minDonorSize) return false;
    } else if (
      sizes[donor] - 1 < minDonorSize ||
      sizes[mirrorDonor] - 1 < minDonorSize
    ) {
      return false;
    }

    regions[r][c] = recipient;
    regions[mirror[0]][mirror[1]] = mirrorRecipient;
    sizes[recipient] += 1;
    sizes[mirrorRecipient] += 1;
    sizes[donor] -= 1;
    sizes[mirrorDonor] -= 1;

    let ok =
      sizes[donor] >= minDonorSize &&
      sizes[mirrorDonor] >= minDonorSize &&
      sizes[recipient] >= 2 &&
      sizes[mirrorRecipient] >= 2;
    if (ok) {
      const groups = regionCells(regions, n);
      ok =
        regionConnected(regions, n, recipient, groups) &&
        regionConnected(regions, n, mirrorRecipient, groups) &&
        regionConnected(regions, n, donor, groups) &&
        (donor === mirrorDonor ||
          regionConnected(regions, n, mirrorDonor, groups));
    }
    if (ok) ok = validateRegions(regions, n, sizes).ok;
    if (ok) ok = isUnique(regions, n, 3000);

    if (!ok) {
      regions[r][c] = donor;
      regions[mirror[0]][mirror[1]] = mirrorDonor;
      sizes[recipient] -= 1;
      sizes[mirrorRecipient] -= 1;
      sizes[donor] += 1;
      sizes[mirrorDonor] += 1;
      return false;
    }
    return true;
  }

  function growSymmetricGuardPair(
    regions,
    sizes,
    solution,
    n,
    recipient,
    minDonorSize,
    rng
  ) {
    const mirrorRecipient = n - 1 - recipient;
    let guard = 0;
    while (sizes[recipient] < 4 && guard < n * n) {
      guard += 1;
      const boundary = [];
      const seen = new Set();
      const cells = regionCells(regions, n)[recipient];
      for (let i = 0; i < cells.length; i += 1) {
        const around = neighbors4(cells[i][0], cells[i][1], n);
        for (let j = 0; j < around.length; j += 1) {
          const key = cellKey(around[j][0], around[j][1]);
          if (regions[around[j][0]][around[j][1]] === recipient) continue;
          if (seen.has(key)) continue;
          seen.add(key);
          boundary.push(around[j]);
        }
      }
      const candidates = shuffle(boundary, rng).filter(function (cell) {
        const donor = regions[cell[0]][cell[1]];
        return (
          donor !== recipient &&
          donor !== mirrorRecipient &&
          sizes[donor] > minDonorSize
        );
      });
      let moved = false;
      for (let i = 0; i < candidates.length; i += 1) {
        if (
          tryMoveSymmetricPair(
            regions,
            sizes,
            solution,
            n,
            recipient,
            candidates[i][0],
            candidates[i][1],
            minDonorSize
          )
        ) {
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
    return sizes[recipient] >= 4;
  }

  function symmetricPatternStyle(n) {
    // 偶数阶没有中心格，镜像对形成两条互相咬合的大区域，视觉上更接近
    // 漩涡 / 双螺旋；奇数阶保留中心区域，视觉上更接近中心对称。
    return n % 2 === 0 ? "spiral" : "center";
  }

  function patternStyleForLevel(difficulty, level, n) {
    if (difficulty === "easy" && level <= GUIDE_SIZES.length) return null;
    if (difficulty === "hard" && level === 195) return null;
    const roll = hashString(
      "animal-sudoku-pattern-v1:" + difficulty + ":" + level
    ) % 100;
    if (roll >= 14) return null;
    return symmetricPatternStyle(n);
  }

  function tryGenerateSymmetricAttempt(difficulty, level, n, attemptSeed) {
    const cfg = DIFFICULTIES[difficulty];
    const rng = createRng(attemptSeed);
    const solution = randomSymmetricSolution(rng, n);
    if (!solution) return null;

    const base = buildSymmetricBase(
      n,
      solution,
      symmetricGuardPairCount(n),
      rng
    );
    if (!base) return null;
    if (!isUnique(base.regions, n, 50000)) return null;

    const protectIndex = randomInt(rng, base.pairs.length);
    const order = shuffle(
      base.pairs.map(function (_, index) {
        return index;
      }),
      rng
    );
    const protectedPair = base.pairs[protectIndex];
    const regions = base.regions;
    const sizes = base.sizes;

    for (let i = 0; i < order.length; i += 1) {
      const index = order[i];
      if (index === protectIndex) continue;
      const recipient = base.pairs[index][0];
      if (
        !growSymmetricGuardPair(
          regions,
          sizes,
          solution,
          n,
          recipient,
          4,
          rng
        )
      ) {
        return null;
      }
    }

    const groups = regionCells(regions, n);
    const finalSizes = groups.map(function (cells) {
      return cells.length;
    });
    if (!validateRegions(regions, n, finalSizes).ok) return null;

    const solve = countSolutions(regions, n, { limit: 2, maxNodes: 60000 });
    if (solve.capped || solve.count !== 1) return null;

    const keys = detectKeys(regions, n, finalSizes);
    if (keys.length !== 2) return null;

    const metrics = computeMetrics(regions, n, finalSizes, difficulty);
    if (metrics.initialKnown < 1) return null;
    // 不输出“初始逻辑就能填满全盘”的图案关；否则困难档会失去推理过程。
    // 图案关仍可能比普通关更直观，但至少不会直接变成全自动答案板。
    if (metrics.initialKnown >= n * n) return null;

    return {
      version: 1,
      difficulty: difficulty,
      difficultyLabel: cfg.label,
      level: level,
      n: n,
      regions: cloneMatrix(regions),
      solution: solution.slice(),
      sizes: finalSizes.slice(),
      keys: keys,
      solutionCount: 1,
      solveNodes: solve.nodes,
      metrics: metrics,
      seed: attemptSeed,
      pattern: symmetricPatternStyle(n),
      meta: {
        hearts: cfg.hearts,
        seconds: cfg.seconds,
        hints: cfg.hints,
        finds: cfg.finds,
        autos: cfg.autos,
        guardCount: base.guardSet.size,
        protectedKeys: 2,
        keyCount: keys.length,
        pattern: symmetricPatternStyle(n),
        protectedPair: protectedPair.slice(),
      },
    };
  }

  // 简单难度第 1–10 关的固定引导关卡。rows 用单字符区域编号表示每一行；
  // 这样固定棋盘可以紧凑保存，也方便测试时逐格核对。
  const GUIDE_LEVELS = [
    {
      n: 4,
      seed: 1715486876,
      rows: ["1100", "1112", "1112", "3322"],
      solution: [2, 0, 3, 1],
    },
    {
      n: 4,
      seed: 236710361,
      rows: ["1000", "1002", "3302", "3333"],
      solution: [2, 0, 3, 1],
    },
    {
      n: 5,
      seed: 4259879737,
      rows: ["10000", "10000", "22220", "23422", "23444"],
      solution: [2, 0, 3, 1, 4],
    },
    {
      n: 5,
      seed: 2225186417,
      rows: ["11102", "14202", "14222", "44223", "44443"],
      solution: [3, 0, 2, 4, 1],
    },
    {
      n: 5,
      seed: 2204830232,
      rows: ["11100", "11133", "11223", "14433", "44433"],
      solution: [3, 0, 2, 4, 1],
      tutorial: {
        kind: "line-key",
        region: 0,
        axis: "row",
        line: 0,
        cells: [[0, 3], [0, 4]],
      },
    },
    {
      n: 6,
      seed: 4173968985,
      rows: ["000011", "000111", "002211", "333241", "533242", "522222"],
      solution: [2, 5, 3, 1, 4, 0],
    },
    {
      n: 6,
      seed: 2295420110,
      rows: ["000001", "400001", "422333", "443335", "444355", "443355"],
      solution: [2, 5, 1, 3, 0, 4],
      tutorial: {
        kind: "two-cell",
        region: 1,
        cells: [[0, 5], [1, 5]],
        // 区域 1（橙）全在最后一列，区域 5（蓝）只可能在最后两列；
        // 区域 1 占住最后一列后，区域 5 只能落到倒数第二列，两色锁住两列。
        lock: { region: 5, axis: "col", line: 4 },
      },
    },
    {
      n: 6,
      seed: 821455386,
      rows: ["000033", "021113", "022113", "223333", "244335", "333335"],
      solution: [0, 3, 1, 4, 2, 5],
    },
    {
      n: 7,
      seed: 4149115724,
      rows: ["3330001", "3330401", "3324444", "3324445", "6644445", "6664555", "6664444"],
      solution: [4, 6, 2, 0, 3, 5, 1],
      tutorial: {
        kind: "two-line",
        axis: "col",
        lines: [0, 1],
        regions: [3, 6],
      },
    },
    {
      n: 8,
      seed: 107481215,
      rows: ["11112200", "11111233", "11111263", "11116663", "41116666", "41566666", "44566666", "77556666"],
      solution: [6, 3, 5, 7, 0, 2, 4, 1],
      pattern: "spiral",
      tutorial: {
        kind: "graduation",
        pattern: "spiral",
      },
    },
  ];

  function parseGuideRegions(spec) {
    return spec.rows.map(function (row) {
      return row.split("").map(function (ch) {
        return Number(ch);
      });
    });
  }

  function getGuidePuzzle(level) {
    const spec = GUIDE_LEVELS[level - 1];
    if (!spec) return null;
    const n = spec.n;
    const cfg = DIFFICULTIES.easy;
    const regions = parseGuideRegions(spec);
    const solution = spec.solution.slice();
    const groups = regionCells(regions, n);
    const sizes = groups.map(function (cells) {
      return cells.length;
    });
    const keys = detectKeys(regions, n, sizes);
    const solve = countSolutions(regions, n, { limit: 2, maxNodes: 60000 });
    const metrics = computeMetrics(regions, n, sizes, "easy");
    return {
      version: 1,
      difficulty: "easy",
      difficultyLabel: cfg.label,
      level: level,
      n: n,
      regions: cloneMatrix(regions),
      solution: solution,
      sizes: sizes,
      keys: keys,
      solutionCount: solve.count,
      solveNodes: solve.nodes,
      metrics: metrics,
      seed: spec.seed,
      pattern: spec.pattern || null,
      tutorial: spec.tutorial ? JSON.parse(JSON.stringify(spec.tutorial)) : null,
      meta: {
        hearts: cfg.hearts,
        seconds: cfg.seconds,
        hints: cfg.hints,
        finds: cfg.finds,
        autos: cfg.autos,
        keyCount: keys.length,
        pattern: spec.pattern || null,
        guide: true,
      },
    };
  }

  function generatePuzzle(options) {
    const opts = options || {};
    const difficulty = DIFFICULTIES[opts.difficulty] ? opts.difficulty : "easy";
    const level = Math.max(1, opts.level === undefined ? 1 : opts.level | 0);
    if (difficulty === "easy" && level <= GUIDE_SIZES.length) {
      return getGuidePuzzle(level);
    }
    const n = nForLevel(difficulty, level);
    const baseSeed = hashString(
      "animal-sudoku-v2:" + difficulty + ":" + level + ":" + (opts.salt || 0)
    );
    const start = Date.now();

    let requestedPattern = null;
    if (opts.pattern === "center" || opts.pattern === "spiral") {
      requestedPattern = opts.pattern;
    } else if (opts.pattern === false || opts.pattern === "none") {
      requestedPattern = null;
    } else {
      requestedPattern = patternStyleForLevel(difficulty, level, n);
    }

    if (requestedPattern) {
      const patternBase = hashString(
        "animal-sudoku-pattern-v1:" +
          difficulty +
          ":" +
          level +
          ":" +
          (opts.salt || 0)
      );
      const patternAttempts = opts.patternAttempts || 4000;
      for (let attempt = 0; attempt < patternAttempts; attempt += 1) {
        const attemptSeed =
          (patternBase + Math.imul(attempt + 1, 0x9e3779b1)) >>> 0;
        const puzzle = tryGenerateSymmetricAttempt(
          difficulty,
          level,
          n,
          attemptSeed
        );
        if (puzzle) {
          puzzle.pattern = requestedPattern;
          puzzle.meta.pattern = requestedPattern;
          puzzle.meta.attempt = attempt;
          puzzle.meta.generationMs = Date.now() - start;
          return puzzle;
        }
      }
    }

    const maxAttempts = opts.maxAttempts || (difficulty === "hard" ? 8000 : 5000);
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const attemptSeed = (baseSeed + Math.imul(attempt + 1, 0x9e3779b1)) >>> 0;
      const puzzle = tryGenerateAttempt(difficulty, level, n, attemptSeed);
      if (puzzle) {
        puzzle.meta.attempt = attempt;
        puzzle.meta.generationMs = Date.now() - start;
        return puzzle;
      }
    }
    throw new Error(
      "关卡生成失败（" + difficulty + " " + n + "×" + n + "）。请再试一次或切换难度。"
    );
  }

  // ---------------------------------------------------------------------------
  // 答案 / 冲突校验
  // ---------------------------------------------------------------------------

  function isValidSolution(regions, stars, n) {
    if (!Array.isArray(stars) || stars.length !== n) return false;
    const rows = new Set();
    const cols = new Set();
    const regs = new Set();
    for (let i = 0; i < stars.length; i += 1) {
      const r = stars[i].r;
      const c = stars[i].c;
      if (r < 0 || r >= n || c < 0 || c >= n) return false;
      if (rows.has(r) || cols.has(c) || regs.has(regions[r][c])) return false;
      rows.add(r);
      cols.add(c);
      regs.add(regions[r][c]);
      for (let j = i + 1; j < stars.length; j += 1) {
        if (Math.abs(stars[j].r - r) <= 1 && Math.abs(stars[j].c - c) <= 1) return false;
      }
    }
    return stars.length === n;
  }

  function conflictsWith(regions, stars, r, c) {
    const reg = regions[r][c];
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      if (star.r === r) return "row";
      if (star.c === c) return "col";
      if (regions[star.r][star.c] === reg) return "region";
      if (Math.abs(star.r - r) <= 1 && Math.abs(star.c - c) <= 1) return "touch";
    }
    return null;
  }

  return {
    DIFFICULTIES: DIFFICULTIES,
    REGION_COLORS: REGION_COLORS,
    REGION_PATTERNS: REGION_PATTERNS,
    DIRECTIONS: DIRECTIONS,
    LEVELS_PER_SIZE_BLOCK: LEVELS_PER_SIZE_BLOCK,
    GUIDE_SIZES: GUIDE_SIZES,
    GUIDE_LEVELS: GUIDE_LEVELS,
    getGuidePuzzle: getGuidePuzzle,
    patternStyleForLevel: patternStyleForLevel,
    symmetricPatternStyle: symmetricPatternStyle,
    hashString: hashString,
    createRng: createRng,
    randomInt: randomInt,
    shuffle: shuffle,
    makeMatrix: makeMatrix,
    cloneMatrix: cloneMatrix,
    neighbors4: neighbors4,
    neighbors8: neighbors8,
    regionCells: regionCells,
    countSolutions: countSolutions,
    isUnique: isUnique,
    randomSolution: randomSolution,
    validateRegions: validateRegions,
    detectKeys: detectKeys,
    propagateLogic: propagateLogic,
    nForLevel: nForLevel,
    generatePuzzle: generatePuzzle,
    computeMetrics: computeMetrics,
    isValidSolution: isValidSolution,
    conflictsWith: conflictsWith,
    cellKey: cellKey,
    _internal: {
      buildBasePuzzle: buildBasePuzzle,
      rebalanceRegions: rebalanceRegions,
      tryGenerateAttempt: tryGenerateAttempt,
      guardCountFor: guardCountFor,
      randomSymmetricSolution: randomSymmetricSolution,
      buildSymmetricBase: buildSymmetricBase,
      tryGenerateSymmetricAttempt: tryGenerateSymmetricAttempt,
      patternStyleForLevel: patternStyleForLevel,
      symmetricGuardPairCount: symmetricGuardPairCount,
    },
  };
});
