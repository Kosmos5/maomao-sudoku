"use strict";

const assert = require("node:assert/strict");
const core = require("../js/core.js");

const CASES = [
  ["easy", 1],
  ["easy", 5],
  ["easy", 10],
  ["easy", 15],
  ["easy", 19],
  ["easy", 26],
  ["medium", 1],
  ["medium", 10],
  ["medium", 24],
  ["medium", 29],
  ["hard", 1],
  ["hard", 4],
  ["hard", 10],
  ["hard", 19],
  ["hard", 37],
  ["hard", 195],
];

function isGuideLevel(difficulty, level) {
  return difficulty === "easy" && level <= core.GUIDE_SIZES.length;
}

function isExactWholeLine(regions, n, cells) {
  if (cells.length !== n) return false;
  const row = cells[0][0];
  if (cells.every((cell) => cell[0] === row)) {
    for (let c = 0; c < n; c += 1) {
      if (regions[row][c] !== regions[cells[0][0]][cells[0][1]]) return false;
    }
    return true;
  }
  const col = cells[0][1];
  if (cells.every((cell) => cell[1] === col)) {
    for (let r = 0; r < n; r += 1) {
      if (regions[r][col] !== regions[cells[0][0]][cells[0][1]]) return false;
    }
    return true;
  }
  return false;
}

function verifyPuzzle(puzzle, difficulty, level) {
  const cfg = core.DIFFICULTIES[difficulty];
  const n = puzzle.n;
  assert.equal(n, core.nForLevel(difficulty, level), "棋盘尺寸应与关卡映射一致");
  assert.equal(puzzle.difficulty, difficulty);
  assert.equal(puzzle.level, level);
  assert.equal(puzzle.solution.length, n);
  assert.equal(puzzle.solutionCount, 1);
  assert.equal(puzzle.meta.hints, 1, "每关提示次数应为 1");
  assert.equal(puzzle.meta.finds, 3, "每关查找次数应为 3");
  assert.equal(Object.prototype.hasOwnProperty.call(puzzle.meta, "autos"), false, "自动排除已移除");

  const groups = core.regionCells(puzzle.regions, n);
  assert.equal(groups.length, n);
  let total = 0;
  groups.forEach(function (cells) {
    total += cells.length;
    assert.ok(cells.length >= 2, "不能存在单格区域");
    assert.equal(isExactWholeLine(puzzle.regions, n, cells), false, "不能恰好等于整行/整列");
  });
  assert.equal(total, n * n, "所有格必须恰好被一个区域覆盖");
  assert.equal(core.validateRegions(puzzle.regions, n, puzzle.sizes).ok, true);

  assert.equal(
    core.isValidSolution(
      puzzle.regions,
      puzzle.solution.map(function (c, r) {
        return { r: r, c: c };
      }),
      n
    ),
    true
  );

  const solver = core.countSolutions(puzzle.regions, n, {
    limit: 2,
    maxNodes: 300000,
  });
  assert.equal(solver.capped, false, "求解器不应触碰节点上限");
  assert.equal(solver.count, 1, "关卡必须唯一解");

  assert.ok(puzzle.keys.length >= cfg.keyRange[0]);
  assert.ok(puzzle.keys.length <= cfg.keyRange[1]);
  assert.ok(puzzle.metrics.initialKnown >= 1, "至少有一个初始可推格");
  if (isGuideLevel(difficulty, level)) {
    assert.equal(n, core.GUIDE_SIZES[level - 1], "引导关卡的尺寸应按固定引导表");
  } else {
    assert.ok(n >= cfg.sizes[0] && n <= cfg.sizes[cfg.sizes.length - 1]);
  }
}

function testSizeMapping() {
  assert.deepEqual(
    Array.from({ length: 10 }, function (_, index) {
      return core.nForLevel("easy", index + 1);
    }),
    core.GUIDE_SIZES,
    "简单前10关应使用固定引导尺寸"
  );
  assert.equal(core.nForLevel("easy", 11), 7);
  assert.equal(core.nForLevel("easy", 19), 8);
  assert.equal(core.nForLevel("medium", 1), 9);
  assert.equal(core.nForLevel("medium", 10), 10);
  assert.equal(core.nForLevel("hard", 1), 11);
  assert.equal(core.nForLevel("hard", 10), 12);
  assert.equal(core.nForLevel("hard", 19), 13);
  assert.equal(core.nForLevel("hard", 195), 11, "参考关卡第 195 关应为 11×11");
  ["easy", "medium", "hard"].forEach(function (difficulty) {
    assert.equal(core.DIFFICULTIES[difficulty].hints, 1, difficulty + " 难度提示次数应为 1");
  });
  assert.equal(core.getGuidePuzzle(1).meta.hints, 1, "引导关提示次数应为 1");
  console.log("PASS 尺寸与关卡映射（含简单前10关引导、第 195 关 11×11 与提示次数）");
}

function testSolvers() {
  const rng = core.createRng(20261217);
  const solution = core.randomSolution(rng, 8);
  assert.ok(Array.isArray(solution));
  assert.equal(new Set(solution).size, 8);
  for (let i = 1; i < solution.length; i += 1) {
    assert.ok(Math.abs(solution[i] - solution[i - 1]) >= 2);
  }

  const conflictResult = core.countSolutions(
    [
      [0, 0, 1, 1],
      [0, 0, 1, 1],
      [2, 2, 3, 3],
      [2, 2, 3, 3],
    ],
    4,
    { limit: 2, maxNodes: 10000 }
  );
  assert.equal(conflictResult.capped, false);
  assert.ok(conflictResult.count >= 1);
  console.log("PASS 非接触解与回溯求解器基础行为");
}

function testPlayerConflictHelpers() {
  const regions = [
    [0, 0, 1, 1],
    [0, 0, 1, 1],
    [2, 2, 3, 3],
    [2, 2, 3, 3],
  ];
  const stars = [
    { r: 0, c: 2 },
    { r: 2, c: 0 },
  ];
  assert.equal(core.conflictsWith(regions, stars, 0, 0), "row");
  assert.equal(core.conflictsWith(regions, stars, 1, 2), "col");
  assert.equal(core.conflictsWith(regions, stars, 1, 3), "region");
  assert.equal(core.conflictsWith(regions, stars, 1, 1), "touch");
  assert.equal(
    core.isValidSolution(regions, [{ r: 0, c: 1 }, { r: 1, c: 3 }, { r: 2, c: 0 }, { r: 3, c: 2 }], 4),
    true
  );
  console.log("PASS 玩家冲突提示辅助函数");
}

function testPropagation() {
  // 6×6 区域块：上面的传播器至少在空白棋盘的布局上能发现一些确定项。
  const rng = core.createRng(4242);
  const solution = core.randomSolution(rng, 6);
  const regions = [
    [0, 0, 0, 1, 1, 1],
    [0, 0, 2, 1, 1, 1],
    [3, 3, 2, 2, 4, 4],
    [3, 3, 2, 2, 4, 4],
    [5, 5, 5, 3, 3, 4],
    [5, 5, 5, 3, 3, 4],
  ];
  const logic = core.propagateLogic(regions, 6, null);
  assert.equal(Array.isArray(logic.board), true);
  assert.equal(logic.board.length, 6);
  assert.ok(logic.steps >= 0);
  assert.equal(Array.isArray(solution), true);
  console.log("PASS 人话式传播器可运行");
}

function testPropagationPlacements() {
  const puzzle = core.getGuidePuzzle(1);
  const logic = core.propagateLogic(puzzle.regions, puzzle.n, null);
  assert.equal(logic.contradiction, false);
  assert.equal(logic.solved, true);
  assert.equal(logic.placements.length, puzzle.n, "应记录每只由传播器放下的动物");
  const solutionCells = new Set(
    puzzle.solution.map(function (c, r) {
      return r + "," + c;
    })
  );
  const seen = new Set();
  logic.placements.forEach(function (placement) {
    const key = placement.r + "," + placement.c;
    assert.ok(
      ["row", "col", "region"].indexOf(placement.unitKind) !== -1,
      "放置理由应记录行/列/区域"
    );
    assert.equal(logic.board[placement.r][placement.c], 1);
    assert.ok(solutionCells.has(key), "传播器放置的动物应位于唯一解上");
    assert.equal(seen.has(key), false, "同一只动物不应重复记录");
    seen.add(key);
  });
  assert.equal(seen.size, puzzle.n);
  console.log("PASS 传播器记录每只动物的放置理由类型");
}

function testEliminationGroups() {
  const puzzle = core.getGuidePuzzle(1);
  const logic = core.propagateLogic(puzzle.regions, puzzle.n, null);
  const groups = logic.eliminationGroups;
  const allowedTypes = ["unit-has-animal", "subset", "neighbor"];
  assert.ok(Array.isArray(groups), "传播器应返回排除分组");
  assert.ok(groups.length > 0, "至少应有一个排除分组");
  const solutionKeys = new Set(
    puzzle.solution.map(function (c, r) {
      return r + "," + c;
    })
  );
  const seen = new Set();
  groups.forEach(function (group) {
    assert.ok(allowedTypes.indexOf(group.type) !== -1, "分组类型应可解释");
    assert.ok(Array.isArray(group.cells) && group.cells.length > 0, "分组应包含新排除的格子");
    group.cells.forEach(function (cell) {
      const key = cell.r + "," + cell.c;
      assert.equal(logic.board[cell.r][cell.c], 2, "分组格子必须是排除格");
      assert.equal(solutionKeys.has(key), false, "分组格子不能在唯一解上");
      assert.equal(seen.has(key), false, "同一格不应出现在多个分组中");
      seen.add(key);
    });
  });
  const xCount = logic.board.flat().filter(function (value) {
    return value === 2;
  }).length;
  assert.equal(seen.size, xCount, "所有推断出的打叉格都应能归入某个分组");
  console.log("PASS 传播器记录每步排除分组，可单独高亮一步");
}

function testDeterminism() {
  const a = core.generatePuzzle({ difficulty: "easy", level: 10 });
  const b = core.generatePuzzle({ difficulty: "easy", level: 10 });
  assert.deepEqual(a.regions, b.regions);
  assert.deepEqual(a.solution, b.solution);
  assert.deepEqual(a.keys, b.keys);
  assert.equal(a.seed, b.seed);
  console.log("PASS 相同难度与关卡号的生成结果可复现");
}

function regionIdsInLines(puzzle, tutorial) {
  const ids = new Set();
  for (let i = 0; i < puzzle.n; i += 1) {
    const cells =
      tutorial.axis === "row"
        ? [[tutorial.lines[0], i], [tutorial.lines[1], i]]
        : [[i, tutorial.lines[0]], [i, tutorial.lines[1]]];
    cells.forEach(function (cell) {
      ids.add(puzzle.regions[cell[0]][cell[1]]);
    });
  }
  return Array.from(ids).sort(function (a, b) {
    return a - b;
  });
}

function testGuideLevels() {
  assert.equal(core.GUIDE_LEVELS.length, 10);
  assert.equal(core.GUIDE_LEVELS.length, core.GUIDE_SIZES.length);
  for (let level = 1; level <= core.GUIDE_LEVELS.length; level += 1) {
    const puzzle = core.getGuidePuzzle(level);
    assert.ok(puzzle, "引导关卡应存在");
    verifyPuzzle(puzzle, "easy", level);
    assert.equal(puzzle.n, core.GUIDE_SIZES[level - 1]);
    assert.equal(puzzle.meta.guide, true);

    if ([5, 7, 9, 10].indexOf(level) === -1) {
      assert.equal(puzzle.tutorial, null);
    }
    if (level === 5) {
      const tutorial = puzzle.tutorial;
      assert.equal(tutorial.kind, "line-key");
      const groups = core.regionCells(puzzle.regions, puzzle.n);
      const cells = groups[tutorial.region];
      assert.ok(cells.length >= 2 && cells.length <= 3);
      const axisIndexes = new Set(
        cells.map(function (cell) {
          return tutorial.axis === "row" ? cell[0] : cell[1];
        })
      );
      assert.equal(axisIndexes.size, 1, "第 5 关的钥匙色应完全位于同一行或同一列");
    }
    if (level === 7) {
      assert.equal(puzzle.tutorial.kind, "two-cell");
      assert.equal(puzzle.tutorial.cells.length, 2);
      puzzle.tutorial.cells.forEach(function (cell) {
        assert.equal(puzzle.regions[cell[0]][cell[1]], puzzle.tutorial.region);
      });
      const lock = puzzle.tutorial.lock;
      assert.ok(lock, "第 7 关需要第二个颜色被逼入相邻列的子集关系");
      assert.equal(lock.region, 5);
      assert.equal(lock.axis, "col");
      assert.equal(lock.line, 4);
      const keyLine = puzzle.tutorial.cells[0][1];
      const groups = core.regionCells(puzzle.regions, puzzle.n);
      groups[puzzle.tutorial.region].forEach(function (cell) {
        assert.equal(cell[1], keyLine, "第 7 关的主颜色应全部位于同一列");
      });
      groups[lock.region].forEach(function (cell) {
        assert.ok(
          cell[1] === keyLine || cell[1] === lock.line,
          "第 7 关的第二个颜色只能出现在被锁的两列中"
        );
      });
      assert.ok(
        groups[lock.region].some(function (cell) {
          return cell[1] === keyLine;
        }),
        "第二个颜色必须有一部分候选在已被占的列"
      );
      assert.ok(
        groups[lock.region].some(function (cell) {
          return cell[1] === lock.line;
        }),
        "第二个颜色必须能被逼到另一列"
      );
    }
    if (level === 9) {
      assert.equal(puzzle.tutorial.kind, "two-line");
      assert.deepEqual(regionIdsInLines(puzzle, puzzle.tutorial), puzzle.tutorial.regions.slice().sort());
    }
    if (level === 10) {
      assert.equal(puzzle.pattern, "spiral");
      assert.equal(puzzle.tutorial.kind, "graduation");
      assert.equal(puzzle.meta.pattern, "spiral");
      verifySymmetricPattern(puzzle, "spiral");
    }
  }
  console.log("PASS 简单第1-10关固定引导关卡、教学特征与第10关螺旋图案");
}

function firstScheduledPatternLevel(style) {
  for (let level = core.GUIDE_SIZES.length + 1; level <= 100; level += 1) {
    const n = core.nForLevel("easy", level);
    if (core.patternStyleForLevel("easy", level, n) === style) return { level: level, n: n };
  }
  return null;
}

function verifySymmetricPattern(puzzle, style) {
  assert.equal(puzzle.pattern, style);
  assert.equal(puzzle.meta.pattern, style);
  assert.equal(puzzle.keys.length, 2);
  assert.ok(puzzle.metrics.initialKnown >= 1);
  assert.ok(
    puzzle.metrics.initialKnown < puzzle.n * puzzle.n,
    "图案关不应是完全由初始逻辑自动填满的答案板"
  );
  for (let r = 0; r < puzzle.n; r += 1) {
    assert.equal(puzzle.solution[puzzle.n - 1 - r], puzzle.n - 1 - puzzle.solution[r]);
    for (let c = 0; c < puzzle.n; c += 1) {
      assert.equal(
        puzzle.regions[r][c],
        puzzle.n - 1 - puzzle.regions[puzzle.n - 1 - r][puzzle.n - 1 - c],
        "颜色区域应 180° 中心对称"
      );
    }
  }
}

function testPatternLevels() {
  ["center", "spiral"].forEach(function (style) {
    const target = firstScheduledPatternLevel(style);
    assert.ok(target, "随机关卡调度中应出现 " + style + " 图案");
    const puzzle = core.generatePuzzle({ difficulty: "easy", level: target.level });
    verifyPuzzle(puzzle, "easy", target.level);
    verifySymmetricPattern(puzzle, style);
  });
  assert.equal(core.patternStyleForLevel("hard", 195, 11), null);
  console.log("PASS 随机关卡中的中心对称与螺旋图案、2 把钥匙和唯一解");
}

function main() {
  testSizeMapping();
  testSolvers();
  testPlayerConflictHelpers();
  testPropagation();
  testPropagationPlacements();
  testEliminationGroups();
  testDeterminism();
  testGuideLevels();
  testPatternLevels();

  CASES.forEach(function (entry) {
    const difficulty = entry[0];
    const level = entry[1];
    const start = Date.now();
    const puzzle = core.generatePuzzle({ difficulty: difficulty, level: level });
    verifyPuzzle(puzzle, difficulty, level);
    console.log(
      "PASS " +
        difficulty +
        " 第 " +
        level +
        " 关 · " +
        puzzle.n +
        "×" +
        puzzle.n +
        " · 钥匙 " +
        puzzle.keys.length +
        " · 用时 " +
        (Date.now() - start) +
        "ms"
    );
  });

  console.log("\n全部核心规则测试通过。");
}

main();
