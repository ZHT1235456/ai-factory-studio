import { Factory, WINDOW, type Snapshot, type Action } from '../../../simulation-core/engine';
import { parseProject, usesCirculation, type Project } from '../../../simulation-core/project';
import { layoutTrajectory, loopTrajectory } from '../../../simulation-core/data';
import { layoutContext } from '../../../simulation-core/layoutContext';
import { cem, rollout, type Weights } from '../../../simulation-core/model';
import baseWeights from '../../../experiments/topology-v3-cpu/weights.json';
import loopWeights from '../../../experiments/circulation-v4-cpu/weights.json';
import {
  acceptanceLine,
  compareDispatch,
  controlledTick,
  enableDispatch,
  observation,
  windowClock,
  type WindowClock,
} from '../../../simulation-core/dispatch';
interface Frame {
  s: Snapshot;
  observation: number[];
  previous: number[];
  anchor: number[];
}
let revision = 0;
let context: number[] = [];
let preview: Factory;
let sim: Factory,
  playing = false,
  speed = 1,
  last = performance.now(),
  fraction = 0,
  frames: Frame[] = [],
  cursor = 0,
  clock: WindowClock,
  weights: Weights = baseWeights;
let override: { name: string; weights: Weights } | undefined;
function frame(): Frame {
  return {
    s: sim.get_state(),
    observation: observation(sim, weights),
    previous: [...clock.previous],
    anchor: [...clock.anchor],
  };
}
function rollingObservation(index: number) {
  const current = frames[index],
    start = frames[Math.max(0, index - WINDOW)];
  const obs = [...current.observation];
  if (current.s.t >= WINDOW && current.s.t - start.s.t < WINDOW) return obs;
  obs[8] = current.s.good - start.s.good;
  obs[9] = current.s.energy - start.s.energy;
  obs[10] = current.s.scrap - start.s.scrap;
  return obs;
}
function publish() {
  if (!sim) return;
  let upcoming: Snapshot | null = null;
  if (playing || fraction > 0) {
    preview.set_state(sim.state);
    controlledTick(preview, weights, context, { ...clock });
    upcoming = preview.state;
  }
  const sample = frames.filter((_, i) => i % 3 === 0);
  const lanes = Object.fromEntries(
    sim.nodes
      .filter((d) => ['cnc', 'robot', 'agv', 'inspection'].includes(d.kind))
      .slice(0, 5)
      .map((d) => [d.id, sample.map((f) => f.s.units[d.id].mode)]),
  );
  postMessage({
    type: 'state',
    revision,
    state: sim.get_state(),
    upcoming,
    fraction,
    metrics: sim.metrics(),
    playing,
    speed,
    times: frames.map((f) => f.s.t),
    observations: observation(sim, weights),
    loopObservation: sim.loopObservation(),
    modelName: override?.name ?? (weights.features === 26 ? 'circulation-v4-cpu' : 'topology-v3-cpu'),
    outlook:
      weights && frames.length && sim.nodes.length
        ? rollout(
            weights,
            rollingObservation(Math.max(0, cursor - WINDOW)),
            rollingObservation(cursor),
            Array(4).fill(sim.state.action),
            context,
          )
        : null,
    previous: clock.previous,
    lanes,
    series: sample.map((f) => [f.s.t, f.s.created - f.s.good - f.s.scrap, f.s.good, f.s.energy]),
  });
}
function step() {
  if (sim.settled()) {
    playing = false;
    return;
  }
  if (cursor < frames.length - 1) frames.splice(cursor + 1);
  controlledTick(sim, weights, context, clock);
  frames.push(frame());
  if (frames.length > 481) frames.shift();
  cursor = frames.length - 1;
  if (sim.settled()) playing = false;
}
function load(p: Project, warm = 0, keep = false) {
  const old = sim;
  sim = new Factory(p);
  weights = override?.weights ?? (usesCirculation(p) ? loopWeights : baseWeights);
  preview = new Factory(sim.p, undefined, sim.layout);
  playing = false;
  fraction = 0;
  context = layoutContext(sim.p, sim.layout);
  postMessage({ type: 'layout', layout: sim.layout, context, revision });
  let carried = false;
  if (
    keep &&
    old &&
    p.seed === old.p.seed &&
    p.order === old.p.order &&
    JSON.stringify(p.orders) === JSON.stringify(old.p.orders)
  ) {
    try {
      const physical = (p: Project) =>
        JSON.stringify([
          p.links,
          p.circuits,
          p.devices.map((d) => [
            d.id,
            d.kind,
            d.x,
            d.z,
            d.yaw,
            d.width,
            d.depth,
            d.height,
            d.scale,
            d.joints,
            d.travel,
            d.route,
            d.section,
            d.palletCount,
            d.kind === 'robot' ? d.cycle : 0,
          ]),
        ]);
      if (physical(old.p) !== physical(p)) throw Error('布局或运动范围变化');
      sim.set_state(old.get_state());
      sim.check();
      carried = true;
    } catch {
      if (old.state.t > 0)
        postMessage({ type: 'notice', revision, message: '布局或容量已变化，仿真从零时刻重新开始' });
    }
  }
  if (!carried) clock = windowClock(sim, weights);
  frames = [frame()];
  cursor = 0;
  for (let i = 0; i < warm; i++) step();
  publish();
}
self.onmessage = (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'load':
        revision = m.revision;
        load(parseProject(JSON.stringify(m.project)), m.warm ?? 0, m.keep);
        break;
      case 'play':
        advanceClock();
        playing = !playing && !sim.settled();
        last = performance.now();
        publish();
        break;
      case 'speed':
        advanceClock();
        speed = Math.max(1, Math.min(64, m.value));
        publish();
        break;
      case 'step':
        playing = false;
        fraction = 0;
        step();
        publish();
        break;
      case 'reset':
        load(sim.p);
        break;
      case 'seek': {
        const idx = frames.findIndex((f) => f.s.t === m.value);
        if (idx < 0) break;
        playing = false;
        fraction = 0;
        cursor = idx;
        sim.set_state(frames[idx].s);
        clock = { previous: [...frames[idx].previous], anchor: [...frames[idx].anchor] };
        publish();
        break;
      }
      case 'fault':
      case 'repair':
        sim[m.type as 'fault' | 'repair'](m.id);
        frames[cursor] = frame();
        publish();
        break;
      case 'action':
        enableDispatch(sim, false);
        sim.p.autoDispatch = false;
        sim.state.action = m.action;
        frames[cursor] = frame();
        publish();
        break;
      case 'auto':
        enableDispatch(sim, !!m.enabled);
        sim.p.autoDispatch = !!m.enabled;
        frames[cursor] = frame();
        publish();
        break;
      case 'stopStation':
      case 'inspectNext':
        if (m.type === 'stopStation') sim.setStopped(m.id, !!m.stopped);
        else sim.inspectNext(m.id, m.outcome);
        frames[cursor] = frame();
        publish();
        break;
      case 'compareDispatch': {
        playing = false;
        fraction = 0;
        publish();
        const test = m.acceptance ? acceptanceLine() : sim;
        const w = m.acceptance ? loopWeights : weights;
        const results = compareDispatch(test, w, m.acceptance ? windowClock(test, w) : clock, !!m.acceptance);
        postMessage({ type: 'comparison', revision, results });
        break;
      }
      case 'weights':
        weights = m.weights;
        override = { name: m.name, weights };
        clock = windowClock(sim, weights);
        if (sim.state.dispatch) delete sim.state.dispatch.current;
        frames = [frame()];
        cursor = 0;
        publish();
        break;
      case 'future': {
        if (!weights) throw Error('尚未加载已训练模型');
        playing = false;
        fraction = 0;
        publish();
        const start = performance.now(),
          x = rollingObservation(cursor),
          previous = rollingObservation(Math.max(0, cursor - WINDOW)),
          strategies: { name: string; actions: Action[] }[] = [
            { name: '当前设置', actions: Array(m.horizon).fill(sim.state.action) },
            { name: '候选策略', actions: Array(m.horizon).fill(m.action) },
          ];
        if (m.plan)
          strategies.push({
            name: 'CEM 推荐',
            actions: cem(weights, previous, x, sim.p.seed + sim.state.t, m.horizon, 36, 4, context).actions,
          });
        const branches = strategies.map((s) => {
          const now = performance.now();
          const pred = rollout(weights!, previous, x, s.actions, context);
          const inference = performance.now() - now;
          const fork = new Factory(sim.p, sim.get_state(), sim.layout);
          const truth = s.actions.map((a) => {
            fork.step(a);
            return observation(fork, weights);
          });
          return {
            ...s,
            pred,
            truth,
            inference,
            good: pred.reduce((sum, o) => sum + o[8], 0),
            verified: fork.state.good - sim.state.good,
            energy: fork.state.energy - sim.state.energy,
          };
        });
        postMessage({
          type: 'future',
          revision,
          branches,
          latency: performance.now() - start,
          timestamp: sim.state.t,
          uncertainty: weights.uncertainty[8],
        });
        break;
      }
      case 'data': {
        const rows = [];
        for (let i = 0; i < m.episodes; i++) {
          const seed = sim.p.seed + i * 7919;
          const samples =
            m.randomize && usesCirculation(sim.p)
              ? loopTrajectory(seed, i, m.steps)
              : layoutTrajectory(seed, i, m.steps, m.randomize ? undefined : sim.p);
          for (const r of samples) rows.push(JSON.stringify(r));
        }
        postMessage({ type: 'download', content: rows.join('\n') + '\n', rows: rows.length });
        break;
      }
    }
  } catch (error) {
    postMessage({ type: 'error', message: String(error) });
  }
};
function advanceClock() {
  const t = performance.now();
  let changed = false;
  if (playing && sim) {
    fraction += Math.min(1, (t - last) / 1000) * speed;
    while (fraction >= 1 && playing) {
      step();
      fraction--;
      changed = true;
    }
    if (!playing) fraction = 0;
  }
  last = t;
  return changed;
}
setInterval(() => {
  if (advanceClock()) publish();
}, 80);
