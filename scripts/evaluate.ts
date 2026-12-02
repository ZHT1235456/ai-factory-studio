import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Factory, defaultAction, type Action } from '../simulation-core/engine';
import { parseProject, randomProject } from '../simulation-core/project';
import { familyProject, families } from '../simulation-core/layoutFamilies';
import { layoutContext } from '../simulation-core/layoutContext';
import { cem, predict, type Weights } from '../simulation-core/model';
import { acceptanceLine, compareDispatch, windowClock } from '../simulation-core/dispatch';
import { loopTrainingProject } from '../simulation-core/data';
const [path, out] = process.argv.slice(2),
  weights = JSON.parse(readFileSync(path + '/weights.json', 'utf8')) as Weights;
const ref = JSON.parse(readFileSync(path + '/parity.json', 'utf8'));
const expected = predict(weights, ref.history, ref.observation, ref.action, ref.layout_context);
const maxDifference = Math.max(...expected.map((v, i) => Math.abs(v - ref.expected[i])));
if (maxDifference > 2e-4) throw Error('PyTorch / JS parity ' + maxDifference);
if (weights.features === 26) {
  const f = acceptanceLine();
  const acceptance = compareDispatch(f, weights, windowClock(f, weights), true);
  const runs = Array.from({ length: 9 }, (_, i) => {
    const seed = 28000001 + i * 2909;
    const { p, family } = loopTrainingProject(seed, i);
    const start = new Factory(p);
    return {
      seed,
      family,
      results: compareDispatch(start, weights, windowClock(start, weights), false, 7200),
    };
  });
  const belt = parseProject(readFileSync('examples/belt-return.aifactory', 'utf8'));
  for (const seed of [907, 1891, 3271]) {
    const start = new Factory({ ...belt, seed });
    runs.push({
      seed,
      family: 'conveyor-return (external)',
      results: compareDispatch(start, weights, windowClock(start, weights), false, 7200),
    });
  }
  writeFileSync(
    out,
    JSON.stringify(
      { torch_js_max_difference: maxDifference, control_interval_s: 12, horizon_s: 48, acceptance, runs },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(acceptance));
  process.exit(0);
}
const runs = [];
let inferenceMs = 0,
  ruleMs = 0;
const cases = weights.context
  ? families.test.flatMap((family, k) =>
      [210021, 210037, 210059].map((seed) => ({ seed: seed + k * 1000, family })),
    )
  : [210021, 210027, 210031, 210037, 210059, 210061, 210067, 210071].map((seed) => ({ seed, family: null }));
for (const { seed, family } of cases) {
  const p = family ? familyProject(family, seed) : randomProject(seed);
  const base = new Factory(p);
  for (let i = 0; i < 7; i++) base.step();
  const previous = base.observe();
  base.step();
  const context = weights.context ? layoutContext(p, base.layout) : undefined;
  const snap = base.get_state();
  for (const policy of ['fixed', 'queue', 'cem']) {
    const f = new Factory(p, snap);
    let h = weights.context ? previous : f.observe(),
      score = 0,
      planTime = 0;
    const startGood = f.state.good,
      startEnergy = f.state.energy;
    for (let i = 0; i < 32; i++) {
      const x = f.observe();
      let a: Action = defaultAction;
      if (policy === 'queue') a = [x[3] > 3 ? 0.25 : 0.85, x[3] > 2 ? 0.95 : 0.6, x[6] > 1 ? 0.93 : 0.68];
      if (policy === 'cem') {
        const t = performance.now();
        a = cem(weights, h, x, seed + i, 3, 24, 3, context).actions[0];
        planTime += performance.now() - t;
      }
      const t = performance.now();
      predict(weights, h, x, a, context);
      inferenceMs += performance.now() - t;
      const st = performance.now();
      const v = f.step(a);
      ruleMs += performance.now() - st;
      score += v.reward;
      f.check();
      h = x;
    }
    runs.push({
      seed,
      ...(family ? { family } : {}),
      policy,
      score,
      good: f.state.good - startGood,
      energy: f.state.energy - startEnergy,
      final_wip: f.metrics().wip,
      planner_ms: planTime / 32,
    });
  }
}
const means = Object.fromEntries(
  ['fixed', 'queue', 'cem'].map((p) => [
    p,
    Object.fromEntries(
      ['score', 'good', 'energy', 'final_wip', 'planner_ms'].map((k) => {
        const subset = runs.filter((x) => x.policy === p);
        return [k, subset.reduce((sum, x) => sum + Number(x[k as keyof typeof x]), 0) / subset.length];
      }),
    ),
  ]),
);
writeFileSync(
  out,
  JSON.stringify(
    {
      seeds: cases.length,
      control_steps: 32,
      control_interval_s: 12,
      torch_js_max_difference: maxDifference,
      one_step_ms: { model: inferenceMs / (runs.length * 32), rule: ruleMs / (runs.length * 32) },
      means,
      runs,
    },
    null,
    2,
  ),
);
console.log(means);
