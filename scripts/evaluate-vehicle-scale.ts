import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Factory, WINDOW } from '../simulation-core/engine';
import { vehicleDemo } from '../simulation-core/vehicleProject';
import { supportsVehicleModel, vehicleInput, vehiclePolicy, vehiclePredict, vehicleWaiting } from '../simulation-core/vehicleForecast';
import type { CarWeights } from '../simulation-core/vehicleForecast';

const [source, out, cutoff, ...directories] = process.argv.slice(2);
assert(source && out && directories.length >= 2 && Number(cutoff) > 0,
  'usage: evaluate-vehicle-scale DATA OUTPUT FIRST_NEW_EPISODE BASELINE_DIR [CONTROL_DIR ...] CANDIDATE_DIR');
type Row = ReturnType<typeof vehicleInput> & { e: number; split: number; y: number[] };
const groups = ['oldTest', 'newTest', 'allTest'] as const;
const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
function accumulator() {
  return { episodes: new Set<number>(), windows: 0, absError: [0, 0, 0], delivering: 0, deliveryError: 0 };
}
function update(g: ReturnType<typeof accumulator>, e: number, errors: number[], delivers: boolean) {
  g.episodes.add(e);
  g.windows++;
  errors.forEach((v, i) => (g.absError[i] += v));
  if (delivers) {
    g.delivering++;
    g.deliveryError += errors[0];
  }
}
function summarize(g: ReturnType<typeof accumulator>) {
  assert(g.windows && g.delivering);
  return {
    episodes: g.episodes.size, windows: g.windows, mae: g.absError.map((v) => v / g.windows),
    positiveDeliveryWindows: g.delivering, positiveDeliveryMae: g.deliveryError / g.delivering,
  };
}
const models = directories.map((dir) => {
  const file = readFileSync(join(dir, 'weights.json'));
  const w: CarWeights = JSON.parse(file.toString('utf8'));
  const report = JSON.parse(readFileSync(join(dir, 'metrics.json'), 'utf8'));
  assert.equal(createHash('sha256').update(file).digest('hex'), report.weights_sha256);
  const p = report.parity;
  const js = vehiclePredict(w, p);
  let total = 0;
  const bins = p.caps.map((cap: number, i: number) => {
    const v = Math.max(0, Math.min(p.raw[i], cap - total));
    total += v;
    return v;
  });
  const wip = Math.max(0, Math.min(p.raw[5], p.pending));
  const expected = [...bins, Math.max(0, Math.min(wip, p.raw[4])), wip];
  const maxDifference = Math.max(...[...js.bins, js.wait, js.wip].map((v, i) => Math.abs(v - expected[i])));
  assert(maxDifference < 2e-5, dir + ' PyTorch/JS mismatch');
  return { name: basename(dir), w, report, maxDifference, oldTest: accumulator(), newTest: accumulator(), allTest: accumulator() };
});

// The same held-out row goes through each candidate's desktop inference entry point.
async function evaluate() {
  const lines = createInterface({ input: createReadStream(source), crlfDelay: Infinity });
  for await (const line of lines) {
    const row: Row = JSON.parse(line);
    if (row.split !== 2) continue;
    const observed = [sum(row.y.slice(0, 4)), row.y[4], row.y[5]];
    for (const model of models) {
      const p = vehiclePredict(model.w, row);
      const errors = [sum(p.bins), p.wait, p.wip].map((v, i) => Math.abs(v - observed[i]));
      update(model.allTest, row.e, errors, observed[0] > 0);
      update(row.e < Number(cutoff) ? model.oldTest : model.newTest, row.e, errors, observed[0] > 0);
    }
  }
  const meta = JSON.parse(readFileSync(source + '.meta.json', 'utf8'));
  const forecasts = Object.fromEntries(models.map((m) => {
    const cohort = m.report.episodes === Number(cutoff) ? m.oldTest : m.allTest;
    assert.equal(cohort.windows, m.report.counts[2]);
    const jsMae = summarize(cohort).mae;
    assert(jsMae.every((v, j) => Math.abs(v - m.report.test_mae[j]) < 2e-5), m.name + ' full-test MAE mismatch');
    return [m.name, {
      latent: m.report.latent, episodes: m.report.episodes, weightsSha256: m.report.weights_sha256,
      parityMaxDifference: m.maxDifference, ...Object.fromEntries(groups.map((g) => [g, summarize(m[g])])),
    }];
  }));
  const runs = [];
  // New seeds and simultaneous starts give the two controllers identical work orders and disturbances.
  for (let i = 0; i < 12; i++) {
    const seed = meta.firstSeed + meta.seedStep * (meta.episodes + i);
    const condition = (['nominal', 'slowBattery', 'batteryStop'] as const)[i % 3];
    const p = vehicleDemo();
    p.seed = seed;
    const battery = p.devices.find((d) => d.vehicleRole === 'kitSource' && d.vehicleKit === 'battery')!;
    if (condition === 'slowBattery') battery.cycle *= 2;
    const results = {};
    for (const { name, w } of [models[0], models[models.length - 1]]) {
      const f = new Factory(structuredClone(p));
      assert(supportsVehicleModel(f));
      let command: ReturnType<typeof vehiclePolicy> | undefined, waiting = 0, wip = 0;
      while (f.state.t < 12000 && !f.settled()) {
        const t = f.state.t;
        if (condition === 'batteryStop' && (t === 180 || t === 360)) f.setStopped(battery.id, t === 180);
        if (t % WINDOW === 0) command = vehiclePolicy(f, w);
        f.tick(command!.action, command!.rates);
        waiting += vehicleWaiting(f);
        wip += f.state.created - f.state.good - f.state.scrap;
      }
      f.check();
      assert(f.settled() && f.state.good === p.order);
      Object.assign(results, { [name]: {
        delivered: f.state.good, seconds: f.state.t, energyKWh: f.state.energy,
        meanWaiting: waiting / f.state.t, meanWip: wip / f.state.t,
      } });
    }
    runs.push({ seed, condition, results });
  }
  const comparison = {
    horizonSeconds: 48, controlIntervalSeconds: WINDOW, firstNewEpisode: Number(cutoff),
    targets: ['48s deliveries', 'mean kit-starved bodies', 'mean body WIP'], forecasts, closedLoop: runs,
  };
  writeFileSync(out, JSON.stringify(comparison, null, 2) + '\n');
  for (const m of models) console.log(m.name, summarize(m.newTest));
}

evaluate().catch((error) => { console.error(error); process.exitCode = 1; });
