const core = require("../js/core.js");
const diffs = ["easy", "medium", "hard"];
const levels = Number(process.argv[2] || 10);
for (const difficulty of diffs) {
  let totalMs = 0, worst = 0, fails = 0;
  for (let level = 1; level <= levels; level += 1) {
    const start = Date.now();
    try {
      const p = core.generatePuzzle({ difficulty, level });
      const ms = Date.now() - start;
      totalMs += ms;
      worst = Math.max(worst, ms);
      console.log(
        difficulty, "L" + level, "n=" + p.n,
        "ms=" + ms, "attempt=" + p.meta.attempt, "nodes=" + p.solveNodes,
        "keys=" + p.keys.length, "sizes=" + p.sizes.join(","),
        "known=" + p.metrics.initialKnown, "holes=" + p.metrics.holes,
        "var=" + p.metrics.variance
      );
    } catch (err) {
      fails += 1;
      const ms = Date.now() - start;
      console.log(difficulty, "L" + level, "FAIL", ms + "ms", err.message);
    }
  }
  console.log("SUMMARY", difficulty, { levels, fails, totalMs, worst });
}
