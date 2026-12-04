import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Factory, type Action } from '../simulation-core/engine';
import { rng, spacerDemo, type WorkOrder } from '../simulation-core/project';
import {
  spacerInput,
  waiting,
  deliveries,
  actionNames,
  featureNames,
} from '../simulation-core/spacerForecast';

const path = process.argv[2] ?? '.cache/spacer-training.jsonl',
  episodes = Number(process.argv[3] ?? 200);
if (!Number.isInteger(episodes) || episodes < 10) throw Error('至少需要 10 条独立轨迹');
mkdirSync(dirname(path), { recursive: true });
const fd = openSync(path, 'w'),
  digest = createHash('sha256'),
  rows = { train: 0, validation: 0, test: 0 };
try {
  for (let episode = 0; episode < episodes; episode++) {
    const split = episode % 10 === 8 ? 'validation' : episode % 10 === 9 ? 'test' : 'train';
    const seed = 310019 + episode * 7919;
    let state = seed;
    const random = () => (state = rng(state)) / 4294967296;
    const p = spacerDemo();
    p.seed = seed;
    const first = p.orders![0];
    first.quantity = 9 + Math.floor(random() * 20);
    p.order = first.quantity;
    if (random() < 0.35) first.drawing = 'GS-370';
    const rush: WorkOrder = {
      id: 'WO-R',
      drawing: first.drawing === 'GS-350' ? 'GS-370' : 'GS-350',
      quantity: 4 + Math.floor(random() * 12),
      priority: 7,
      due: 2600,
      release: Math.floor(random() * 520),
    };
    for (const d of p.devices) {
      d.failure = 0;
      if (d.spacerOperation === 'grind') {
        d.cycle = 34 + Math.round(random() * 50);
        d.setupSeconds = 18 + Math.round(random() * 46);
        d.quality = 0.87 + 0.12 * random();
      }
    }
    if (episode % 4 === 0) rush.afterOrder = first.id;
    if (episode % 3 !== 0) rush.sortDestinations = { 'TR-01': random() < 0.5 ? 'A-IN' : 'B-IN' };
    if (episode % 4 === 1)
      first.sortDestinations = { 'TR-01': rush.sortDestinations?.['TR-01'] === 'A-IN' ? 'B-IN' : 'A-IN' };
    const live = episode % 4 === 2,
      insertAt = 240 + Math.floor(random() * 250);
    if (!live) {
      p.orders!.push(rush);
      p.order += rush.quantity;
    }
    const f = new Factory(p);
    let action: Action = [random(), random(), random()],
      rates: Record<string, number> = {},
      epoch = 0,
      finishedAt = 0;
    const counts = [0, 0];
    const samples: {
      t: number;
      input: ReturnType<typeof spacerInput>;
      good: number[];
      wait: number[];
      currentWait: number[];
      epoch: number;
    }[] = [];
    const broken = episode % 5 === 1 ? 'CNC-02' : episode % 5 === 3 ? 'CNC-03' : '';
    for (let t = 0; t <= 5200; t++) {
      if (live && t === insertAt) {
        f.reviseOrders([...f.p.orders!, { ...rush, release: t }]);
        epoch++;
      }
      if (broken && (t === 380 || t === 445)) {
        f.setStopped(broken, t === 380);
        epoch++;
      }
      if (t % 144 === 0) {
        action = [random(), random(), random()];
        rates = {};
        for (const d of p.devices)
          if (['source', 'cnc', 'conveyor', 'agv'].includes(d.kind))
            rates[d.id] = [0.65, 1, 1, 1.25][Math.floor(random() * 4)];
        epoch++;
      }
      const queue = waiting(f);
      queue.forEach((v, i) => (counts[i] += v));
      if (t % 12 === 0)
        samples.push({
          t,
          input: spacerInput(f, action, rates),
          good: deliveries(f),
          wait: [...counts],
          currentWait: queue,
          epoch,
        });
      if (f.settled()) {
        finishedAt ||= t;
        if (t >= finishedAt + 48) break;
      }
      f.tick(action, rates);
    }
    f.check();
    if (!finishedAt) throw Error('训练工单未闭环 ' + episode);
    for (let i = 0; i + 4 < samples.length; i++) {
      const cur = samples[i],
        next = samples[i + 4];
      if (cur.epoch !== next.epoch || cur.t > finishedAt) continue;
      const y: number[] = [];
      for (let j = i + 1; j <= i + 4; j++)
        y.push(...samples[j].good.map((n, k) => n - samples[j - 1].good[k]));
      for (let j = 0; j < 4; j++)
        if (samples[i + j + 1].good.some((n, k) => n - cur.good[k] > cur.input.caps[j][k]))
          throw Error('交付数超出可达上界 ' + episode + ' · ' + cur.t);
      y.push(...next.wait.map((n, k) => (n - cur.wait[k]) / 48));
      const past = samples[Math.max(0, i - 4)].good;
      const line =
        JSON.stringify({
          episode,
          seed,
          split,
          t: cur.t,
          ...cur.input,
          next: next.input.x,
          y,
          persistence: [...cur.good.map((n, j) => n - past[j]), ...cur.currentWait],
        }) + '\n';
      writeSync(fd, line);
      digest.update(line);
      rows[split]++;
    }
  }
} finally {
  closeSync(fd);
}
const manifest = {
  schema: 'gearbox-spacer-jepa-v1',
  episodes,
  firstSeed: 310019,
  seedStep: 7919,
  features: featureNames,
  actions: actionNames,
  rows,
  sha256: digest.digest('hex'),
};
writeFileSync(path + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ episodes, rows, sha256: manifest.sha256 }));
