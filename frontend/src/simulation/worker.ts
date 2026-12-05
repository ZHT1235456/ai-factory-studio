import { Factory, WINDOW, type Snapshot, type Action } from '../../../simulation-core/engine';
import {
  parseProject,
  sortingCells,
  sortingDemo,
  usesCirculation,
  type OrderPlan,
  type Project,
} from '../../../simulation-core/project';
import { layoutTrajectory, loopTrajectory } from '../../../simulation-core/data';
import { layoutContext } from '../../../simulation-core/layoutContext';
import { compareSorting } from '../../../simulation-core/sortingTrial';
import { compareSpacerRush } from '../../../simulation-core/spacerTrial';
import { predictSpacer, spacerInput, supportsSpacerForecast } from '../../../simulation-core/spacerForecast';
import spacerWeights from '../../../experiments/spacer-jepa-cpu/weights.json';
import { vehicleModelId, vehicleWeights } from '../../../simulation-core/vehicleModel';
import { supportsVehicleModel, vehicleInput, vehiclePredict } from '../../../simulation-core/vehicleForecast';
import { compareVehicles } from '../../../simulation-core/vehicleTrial';
import { cem, type Weights } from '../../../simulation-core/model';
import baseWeights from '../../../experiments/topology-v3-cpu/weights.json';
import loopWeights from '../../../experiments/circulation-v4-cpu/weights.json';
import {
  acceptanceLine,
  compareDispatch,
  controlledTick,
  dispatchForecast,
  enableDispatch,
  forecastLimits,
  observation,
  windowClock,
  type WindowClock,
} from '../../../simulation-core/dispatch';
interface Frame {
  s: Snapshot;
  plan: OrderPlan & Pick<Project, 'autoDispatch'>;
  observation: number[];
  previous: number[];
  anchor: number[];
}
let revision = 0;
let context: number[] = [];
let timelineStations: string[] = [];
let preview: Factory;
let sim: Factory,
  playing = false,
  orderConfirmed = false,
  speed = 1,
  last = performance.now(),
  fraction = 0,
  frames: Frame[] = [],
  prefix: Frame[] = [],
  cursor = 0,
  clock: WindowClock,
  weights: Weights = baseWeights;
let override: { name: string; weights: Weights } | undefined;
function frame(): Frame {
  return {
    s: sim.get_state(),
    plan: { order: sim.p.order, orders: sim.p.orders, autoDispatch: sim.p.autoDispatch },
    observation: sim.loopObservation(),
    previous: [...clock.previous],
    anchor: [...clock.anchor],
  };
}
function rollingObservation(index: number) {
  const at = (i: number) => i >= 0 ? frames[i] : prefix[Math.max(0, prefix.length + i)] ?? frames[0];
  const current = at(index), start = at(index - WINDOW);
  const obs = current.observation.slice(0, weights.features);
  obs[8] = current.s.good - start.s.good;
  obs[9] = current.s.energy - start.s.energy;
  obs[10] = current.s.scrap - start.s.scrap;
  return obs;
}
function restartFrames(carryHistory: boolean) {
  prefix = carryHistory ? [...prefix, ...frames.slice(0, cursor)].slice(-2 * WINDOW) : [];
  frames = [frame()];
  cursor = 0;
}
function modelName() {
  if (sim?.vehicleLine) return vehicleModelId;
  return override?.name ?? (weights.features === 26 ? 'circulation-v4-cpu' : 'topology-v3-cpu');
}
function publish(orderUpdate?: { plan: Frame['plan']; request?: number }) {
  if (!sim) return;
  let upcoming: Snapshot | null = null;
  const newWindow =
    orderConfirmed &&
    sim.state.dispatch?.enabled &&
    sim.state.t % WINDOW === 0 &&
    sim.state.good < sim.p.order;
  if (playing || fraction > 0 || newWindow) {
    preview.set_state(sim.state);
    controlledTick(preview, weights, context, { ...clock });
    if (playing || fraction > 0) upcoming = preview.state;
  }
  const decision = sim.state.dispatch?.current ?? (newWindow ? preview.state.dispatch?.current : undefined);
  const sample = frames.filter((_, i) => i % 3 === 0);
  const current = rollingObservation(cursor), previous = rollingObservation(cursor - WINDOW);
  const spacerOutlook = supportsSpacerForecast(sim.p)
    ? predictSpacer(spacerWeights, spacerInput(sim, decision?.action ?? sim.state.action, decision?.rates))
    : null;
  const carOutlook = supportsVehicleModel(sim)
    ? vehiclePredict(vehicleWeights, vehicleInput(sim, decision?.action ?? sim.state.action, decision?.rates))
    : null;
  const outlook =
    weights && frames.length && sim.nodes.length && !sim.vehicleLine
      ? dispatchForecast(
          sim,
          weights,
          previous,
          current,
          Array(4).fill(decision?.action ?? sim.state.action),
          context,
          forecastLimits(sim, 4),
          decision,
        )
      : carOutlook
        ? carOutlook.bins.map((n) => {
            const row = [...current];
            row[8] = n;
            return row;
          })
        : null;
  if (spacerOutlook && outlook)
    outlook.forEach((row, i) => (row[8] = spacerOutlook.bins[i][0] + spacerOutlook.bins[i][1]));
  const lanes = Object.fromEntries(timelineStations.map((id) => [id, sample.map((f) => f.s.units[id].mode)]));
  postMessage({
    type: 'state',
    revision,
    state: sim.get_state(),
    upcoming,
    fraction,
    metrics: sim.metrics(),
    playing,
    orderConfirmed,
    settled: sim.settled(),
    orderUpdate,
    speed,
    times: frames.map((f) => f.s.t),
    observations: current,
    loopObservation: sim.loopObservation(),
    modelName: modelName(),
    outlook,
    spacerOutlook,
    carOutlook,
    previous,
    lanes,
    series: sample.map((f) => [f.s.t, f.s.created - f.s.good - f.s.scrap, f.s.good, f.s.energy]),
  });
  return decision;
}
function recordIntervention() {
  if (cursor < frames.length - 1 && JSON.stringify(frames[cursor].s) !== JSON.stringify(sim.state))
    frames.length = cursor + 1;
  frames[cursor] = frame();
  publish();
}
function step() {
  if (sim.settled()) {
    playing = false;
    return;
  }
  if (cursor < frames.length - 1) frames.splice(cursor + 1);
  controlledTick(sim, weights, context, clock);
  frames.push(frame());
  if (frames.length > 481) {
    prefix.push(frames.shift()!);
    if (prefix.length > 2 * WINDOW) prefix.shift();
  }
  cursor = frames.length - 1;
  if (sim.settled()) playing = false;
}
function load(p: Project, keep = false) {
  const old = sim;
  orderConfirmed = keep && orderConfirmed;
  sim = new Factory(p);
  const cells = sortingCells(p).flatMap(({ station, lanes }) => [station, ...lanes]);
  const other = sim.nodes.filter((d) => ['cnc', 'transfer', 'agv', 'inspection'].includes(d.kind));
  timelineStations = [...new Set([...cells, ...other].map((d) => d.id))].slice(0, 5);
  if (sim.vehicleLine)
    timelineStations = sim.nodes
      .filter((d) => ['cockpit', 'marriage', 'battery', 'wheels', 'audit'].includes(d.vehicleRole ?? ''))
      .map((d) => d.id);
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
          p.product,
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
            d.route,
            d.section,
            d.palletCount,
            d.finishBore,
            d.frontFace,
            d.spacerOperation,
            d.vehicleRole,
            d.vehicleKit,
            d.setupSeconds,
            d.sorting,
            d.kind === 'transfer' ? d.cycle : 0,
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
  // A new name or finish changes how existing frames look, but every simulated operation is the same.
  const processSettings = (project: Project) => JSON.stringify([
    project.seed, project.order, project.orders, project.autoDispatch, project.links, project.circuits,
    project.devices.map(({ name, group, color, material, ...device }) => device),
  ]);
  if (carried && processSettings(old.p) === processSettings(sim.p)) frames[cursor] = frame();
  else restartFrames(carried);
  publish();
}
self.onmessage = (e) => {
  const m = e.data;
  if (m.type !== 'load' && m.revision !== undefined && m.revision !== revision) return;
  try {
    switch (m.type) {
      case 'load':
        revision = m.revision;
        load(parseProject(JSON.stringify(m.project)), m.keep);
        break;
      case 'reviseOrders': {
        advanceClock();
        const firstIssue = !orderConfirmed && m.intent !== 'edit';
        const oldOrders = sim.p.orders;
        sim.reviseOrders(m.orders, firstIssue);
        orderConfirmed ||= firstIssue;
        const plan = { order: sim.p.order, orders: sim.p.orders, autoDispatch: sim.p.autoDispatch };
        Object.assign(preview.p, plan);
        if (sim.state.t === 0) clock = windowClock(sim, weights);
        if (oldOrders !== sim.p.orders && cursor < frames.length - 1) frames.splice(cursor + 1);
        frames[cursor] = frame();
        if (m.intent === 'step') {
          playing = false;
          fraction = 0;
          step();
        } else if (m.intent === 'run' || sim.settled()) {
          playing = !sim.settled();
          fraction = 0;
        }
        last = performance.now();
        publish({ plan, request: m.request });
        break;
      }
      case 'play':
        if (!orderConfirmed) break;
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
        if (!orderConfirmed) break;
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
        const plan = frames[idx].plan;
        const changedPlan =
          sim.p.orders !== plan.orders ||
          sim.p.order !== plan.order ||
          sim.p.autoDispatch !== plan.autoDispatch;
        Object.assign(sim.p, plan);
        Object.assign(preview.p, plan);
        sim.set_state(frames[idx].s);
        clock = { previous: [...frames[idx].previous], anchor: [...frames[idx].anchor] };
        publish(changedPlan ? { plan } : undefined);
        break;
      }
      case 'fault':
      case 'repair':
        sim[m.type as 'fault' | 'repair'](m.id);
        recordIntervention();
        break;
      case 'action':
        enableDispatch(sim, false);
        sim.p.autoDispatch = false;
        sim.state.action = m.action;
        recordIntervention();
        break;
      case 'auto':
        enableDispatch(sim, !!m.enabled);
        sim.p.autoDispatch = !!m.enabled;
        recordIntervention();
        break;
      case 'stopStation':
      case 'inspectNext':
        if (m.type === 'stopStation') sim.setStopped(m.id, !!m.stopped);
        else sim.inspectNext(m.id, m.outcome);
        recordIntervention();
        break;
      case 'compareSpacerRush': {
        if (m.live) {
          advanceClock();
          playing = false;
          fraction = 0;
          publish();
        }
        postMessage({
          type: 'spacerComparison',
          revision,
          results: compareSpacerRush(spacerWeights, m.live ? sim : undefined),
        });
        last = performance.now();
        break;
      }
      case 'compareSorting': {
        playing = false;
        fraction = 0;
        publish();
        postMessage({ type: 'sortingComparison', revision, results: compareSorting(loopWeights) });
        break;
      }
      case 'compareDispatch': {
        playing = false;
        fraction = 0;
        publish();
        const test = m.acceptance ? acceptanceLine(sortingDemo()) : sim;
        const w = m.acceptance ? loopWeights : weights;
        const results = compareDispatch(
          test,
          w,
          m.acceptance ? windowClock(test, w) : clock,
          !!m.acceptance,
          m.acceptance ? 3600 : 1800,
          true,
        );
        postMessage({ type: 'comparison', revision, results });
        break;
      }
      case 'compareVehicles': {
        if (!supportsVehicleModel(sim)) throw Error('整车预测需要接通主线、八路供料与返修位');
        advanceClock();
        playing = false;
        fraction = 0;
        const decision = publish();
        postMessage({ type: 'vehicleComparison', revision, result: compareVehicles(sim, vehicleWeights, decision) });
        last = performance.now();
        break;
      }
      case 'firstVehicle': {
        if (!sim.vehicleLine || !orderConfirmed) break;
        playing = false;
        fraction = 0;
        const limit = sim.state.t + 900;
        while (!sim.settled() && !sim.state.vehicleLine!.fitted.wheels && sim.state.t < limit) step();
        last = performance.now();
        publish();
        break;
      }
      case 'weights':
        weights = m.weights;
        override = { name: m.name, weights };
        // A checkpoint switch can happen halfway through a window. Its origin counters remain valid.
        clock.previous = rollingObservation(cursor - (sim.state.t ? ((sim.state.t - 1) % WINDOW) + 1 : 0));
        if (sim.state.dispatch) delete sim.state.dispatch.current;
        restartFrames(true);
        publish();
        break;
      case 'future': {
        if (!weights) throw Error('尚未加载已训练模型');
        playing = false;
        fraction = 0;
        const decision = publish();
        const start = performance.now(),
          x = rollingObservation(cursor),
          previous = rollingObservation(cursor - WINDOW),
          limits = forecastLimits(sim, m.horizon),
          strategies: { name: string; actions: Action[] }[] = [
            { name: '当前设置', actions: Array(m.horizon).fill(decision?.action ?? sim.state.action) },
            { name: '候选策略', actions: Array(m.horizon).fill(m.action) },
          ];
        if (m.plan)
          strategies.push({
            name: 'CEM 推荐',
            actions: cem(weights, previous, x, sim.p.seed + sim.state.t, m.horizon, 36, 4, context, limits)
              .actions,
          });
        const branches = strategies.map((s, index) => {
          const now = performance.now();
          const committed = index === 0 ? decision : undefined;
          const pred = dispatchForecast(sim, weights, previous, x, s.actions, context, limits, committed);
          const inference = performance.now() - now;
          const fork = new Factory(sim.p, sim.get_state(), sim.layout);
          const truth = s.actions.map((a) => {
            const before = [fork.state.good, fork.state.energy, fork.state.scrap];
            for (let i = 0; i < WINDOW && !fork.settled(); i++)
              fork.tick(a, committed && fork.state.t < committed.t + WINDOW ? committed.rates : undefined);
            const row = observation(fork, weights);
            row[8] = fork.state.good - before[0];
            row[9] = fork.state.energy - before[1];
            row[10] = fork.state.scrap - before[2];
            return row;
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
          forecastEpoch: m.forecastEpoch,
          remote: m.remoteRequest
            ? {
                request: m.remoteRequest,
                run: modelName(),
                history: previous,
                observation: x,
                actions: branches.at(-1)!.actions,
                layout_context: context,
                limits,
              }
            : undefined,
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
    if (m.type === 'reviseOrders') {
      publish();
      postMessage({
        type: 'orderError',
        request: m.request,
        revision,
        message: error instanceof Error ? error.message : String(error),
      });
    } else postMessage({ type: 'error', revision, message: String(error) });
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
