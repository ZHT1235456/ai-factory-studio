import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { Factory, type Action } from '../simulation-core/engine';
import { vehicleDemo } from '../simulation-core/vehicleProject';
import { rng } from '../simulation-core/project';
import type { StationRates } from '../simulation-core/stationRates';
import { vehicleInput, vehicleWaiting, vehicleFeatures } from '../simulation-core/vehicleForecast';
const file = process.argv[2] ?? '.cache/vehicle-train.jsonl',
  episodes = Number(process.argv[3] ?? 180),
  maxTicks = Number(process.argv[4] ?? 4500);
if (!Number.isInteger(episodes) || episodes < 10) throw Error('至少需要10条轨迹');
if (!Number.isSafeInteger(maxTicks) || maxTicks < 48) throw Error('轨迹时限至少为 48 个仿真秒');
mkdirSync(dirname(file), { recursive: true });
const fd = openSync(file, 'w'),
  counts = [0, 0, 0];
try {
  for (let e = 0; e < episodes; e++) {
    const seed = 50951 + 7919 * e;
    let r = seed;
    const rand = () => (r = rng(r)) / 4294967296;
    const p = vehicleDemo();
    p.seed = seed;
    p.order = p.orders![0].quantity = 8 + Math.floor(rand() * 24);
    for (const d of p.devices.filter((d) => d.vehicleRole)) {
      d.cycle = Math.max(5, Math.round(d.cycle * (0.65 + rand() * 0.8)));
      if (d.vehicleRole === 'kitSource' && rand() < 0.33) d.cycle = Math.round(d.cycle * (1 + 2 * rand()));
      d.failure = rand() * 0.009;
      d.repair = Math.round(12 + rand() * 33);
    }
    const f = new Factory(p),
      stalls = f.vehicleLine!.cells.filter((d) => d.vehicleRole === 'kitSource' || d.vehicleRole === 'audit');
    const stop = stalls[Math.floor(rand() * stalls.length)].id,
      stopAt = Math.floor(rand() * 650) + 50,
      resume = stopAt + 50 + Math.floor(130 * rand());
    let action: Action = [0.5, 0.5, 0.5],
      rates: StationRates = {},
      changes = 0;
    const samples: {
      input: ReturnType<typeof vehicleInput>;
      good: number;
      wip: number;
      wait: number;
      t: number;
      changes: number;
    }[] = [];
    let waitSum = 0,
      wipSum = 0;
    for (let tick = 0; tick < maxTicks; tick++) {
      if (tick === stopAt || tick === resume) {
        f.setStopped(stop, tick === stopAt);
        changes++;
      }
      if (tick % 144 === 0) {
        action = [rand(), rand(), rand()];
        rates = {};
        for (const d of f.vehicleLine!.cells) if (rand() < 0.26) rates[d.id] = 0.7 + rand() * 0.55;
        changes++;
      }
      if (tick % 12 === 0) {
        samples.push({
          input: vehicleInput(f, action, rates),
          t: tick,
          good: f.state.good,
          wip: wipSum,
          wait: waitSum,
          changes,
        });
        if (f.settled()) break;
      }
      f.tick(action, rates);
      waitSum += vehicleWaiting(f);
      wipSum += f.state.created - f.state.good - f.state.scrap;
    }
    f.check();
    if (!f.settled()) throw Error('轨迹未正常交付 ' + seed);
    const split = e % 10 === 9 ? 2 : e % 10 === 8 ? 1 : 0;
    for (let i = 0; i + 4 < samples.length; i++) {
      const cur = samples[i],
        end = samples[i + 4];
      if (cur.changes !== end.changes) continue;
      // A stop or command change inside the prediction interval invalidates its action condition.
      if ([stopAt, resume].some((t) => t > cur.t && t < end.t)) continue;
      const bins = Array.from({ length: 4 }, (_, j) => samples[i + j + 1].good - samples[i + j].good);
      if (bins.some((_, j) => bins.slice(0, j + 1).reduce((a, b) => a + b, 0) > cur.input.caps[j]))
        throw Error('错误的出库上限 ' + seed);
      const past = samples[Math.max(0, i - 4)],
        y = [...bins, (end.wait - cur.wait) / 48, (end.wip - cur.wip) / 48];
      const baseline = [cur.good - past.good, cur.input.x.at(-2), cur.input.x.at(-3)];
      writeSync(fd, JSON.stringify({ e, split, ...cur.input, next: end.input.x, y, baseline }) + '\n');
      counts[split]++;
    }
  }
} finally {
  closeSync(fd);
}
writeFileSync(
  file + '.meta.json',
  JSON.stringify({ episodes, firstSeed: 50951, seedStep: 7919, maxTicks, features: vehicleFeatures, counts }),
);
console.log({ episodes, counts });
