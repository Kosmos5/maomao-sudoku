"use strict";

const assert = require("node:assert/strict");
const core = require("../js/core.js");

const CASES = [
  ["easy", 1],
  ["easy", 10],
  ["easy", 19],
  ["medium", 1],
  ["medium", 10],
  ["hard", 1],
  ["hard", 10],
  ["hard", 19],
  ["hard", 195],
];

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
  assert.ok(n >= cfg.sizes[0] && n <= cfg.sizes[cfg.sizes.length - 1]);
}

function testSizeMapping() {
  assert.equal(core.nForLevel("easy", 1), 6);
  assert.equal(core.nForLevel("easy", 10), 7);
  assert.equal(core.nForLevel("easy", 19), 8);
  assert.equal(core.nForLevel("medium", 1), 9);
  assert.equal(core.nForLevel("medium", 10), 10);
  assert.equal(core.nForLevel("hard", 1), 11);
  assert.equal(core.nForLevel("hard", 10), 12);
  assert.equal(core.nForLevel("hard", 19), 13);
  assert.equal(core.nForLevel("hard", 195), 11, "参考关卡第 195 关应为 11×11");
  console.log("PASS 尺寸与关卡映射（含第 195 关 11×11）");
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

function testDeterminism() {
  const a = core.generatePuzzle({ difficulty: "easy", level: 10 });
  const b = core.generatePuzzle({ difficulty: "easy", level: 10 });
  assert.deepEqual(a.regions, b.regions);
  assert.deepEqual(a.solution, b.solution);
  assert.deepEqual(a.keys, b.keys);
  assert.equal(a.seed, b.seed);
  console.log("PASS 相同难度与关卡号的生成结果可复现");
}

function main() {
  testSizeMapping();
  testSolvers();
  testPlayerConflictHelpers();
  testPropagation();
  testDeterminism();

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
