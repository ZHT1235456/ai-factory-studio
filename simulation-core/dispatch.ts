import { Factory, orderCounts, WINDOW, type Action } from './engine';
import { cem, constrainForecast, predict, rollout, type ForecastLimit, type Weights } from './model';
import { layoutContext } from './layoutContext';
import { edgeKey } from './layout';
import { machineTendingDemo, scheduledOrders, transportLinks, type Device } from './project';
import { driveLabel, type StationRates } from './stationRates';

export interface Decision {
  t: number;
  action: Action;
  estimate: number;
  startGood: number;
  limited: boolean;
  rates?: StationRates;
}
export interface DispatchState {
  enabled: boolean;
  scope?: 'line';
  current?: Decision;
  last?: Decision & { actual: number };
}
export interface WindowClock {
  previous: number[];
  anchor: number[];
}
export function observation(f: Factory, w: Weights) {
  return w.features === 26 ? f.loopObservation() : f.observe();
}

// Bounds come from this snapshot's work orders and viable directed transfers. A stopped upstream
// station still leaves the products already downstream available for delivery.
export function forecastLimits(f: Factory, horizon: number): ForecastLimit[] {
  if (f.settled())
    return Array.from({ length: horizon }, () => ({ available: 0, deliverable: 0, settled: true }));
  const inputs = new Map<string, { from: string; arm?: string }[]>();
  const normal = new Set(f.p.links.map(([a, b]) => edgeKey(a, b)));
  const physical = new Set(Object.keys(f.layout.edges));
  const connect = (from: string, to: string, arm?: string) => {
    const upstream = inputs.get(to) ?? [];
    upstream.push({ from, arm });
    inputs.set(to, upstream);
  };
  for (const [from, to] of f.p.links) if (physical.has(edgeKey(from, to))) connect(from, to);
  for (const plan of Object.values(f.layout.plans)) {
    const pick = edgeKey(plan.from, plan.robot),
      place = edgeKey(plan.robot, plan.to);
    physical.add(pick);
    physical.add(place);
    if (normal.has(pick) && normal.has(place)) {
      connect(plan.from, plan.to, plan.robot);
      connect(plan.robot, plan.to);
    }
  }
  const orders = scheduledOrders(f.p).map((order) => ({ ...order, ...orderCounts(f.p, f.state, order.id) }));
  const pallets = f.nodes.reduce((n, d) => n + (d.palletCount ?? 0), 0);
  return Array.from({ length: horizon }, (_, i) => {
    const span = (i + 1) * WINDOW;
    const open = new Set(
      f.nodes
        .filter((d) => {
          const u = f.state.units[d.id];
          return !u.stopped && u.repair <= span && !f.layout.obstructed.includes(d.id);
        })
        .map((d) => d.id),
    );
    const queue = f.nodes.filter((d) => d.kind === 'sink' && open.has(d.id)).map((d) => d.id);
    const reachable = new Set(queue);
    for (const id of queue) {
      for (const { from, arm } of inputs.get(id) ?? []) {
        if (!open.has(from) || (arm && !open.has(arm)) || reachable.has(from)) continue;
        reachable.add(from);
        queue.push(from);
      }
    }
    const sources = f.nodes.filter((d) => d.kind === 'source' && open.has(d.id));
    const supply = sources.some((d) => reachable.has(d.id));
    const downstream = new Map<string, number>();
    for (const id of open) {
      const u = f.state.units[id];
      for (const part of u.active ? [u.active, ...u.queue] : u.queue) {
        if (part.id < 0) continue;
        // A rejected piece must finish its assigned rework circuit before resuming normal flow.
        const route = part.nextStops ?? [];
        if (
          !reachable.has(route.at(-1) ?? id) ||
          route.some((to, i) => !open.has(to) || !physical.has(edgeKey(i ? route[i - 1] : id, to)))
        )
          continue;
        const order = part.order ?? orders[0].id;
        downstream.set(order, (downstream.get(order) ?? 0) + 1);
      }
    }
    let available = 0,
      deliverable = 0;
    for (const order of orders) {
      const pending = order.quantity - order.good;
      const released = order.release <= f.state.t + span;
      available += released && sources.length ? pending : order.wip;
      deliverable += released && supply ? pending : (downstream.get(order.id) ?? 0);
    }
    return pallets ? { available, deliverable, pallets } : { available, deliverable };
  });
}
export function windowClock(f: Factory, w: Weights): WindowClock {
  return { previous: observation(f, w), anchor: [f.state.good, f.state.energy, f.state.scrap] };
}
export function enableDispatch(f: Factory, enabled: boolean, scope?: 'line') {
  f.state.dispatch = { enabled, last: f.state.dispatch?.last, ...(scope ? { scope } : {}) };
}

// Use the least congested usable outlet so a stopped parallel branch does not throttle a healthy one.
function stationCandidates(f: Factory) {
  const downstream = new Map<string, Set<string>>();
  const upstream = new Map<string, Set<string>>();
  const connect = (from: string, to: string) => {
    if (!downstream.has(from)) downstream.set(from, new Set());
    if (!upstream.has(to)) upstream.set(to, new Set());
    downstream.get(from)!.add(to);
    upstream.get(to)!.add(from);
  };
  for (const [a, b] of transportLinks(f.p)) if (f.layout.edges[edgeKey(a, b)]) connect(a, b);
  for (const plan of Object.values(f.layout.plans)) {
    connect(plan.from, plan.robot);
    connect(plan.robot, plan.to);
  }
  const load = (id: string) => {
    const u = f.state.units[id];
    return u.stopped || u.repair || f.layout.obstructed.includes(id)
      ? Infinity
      : Number(!!u.active || !!u.job) + u.queue.length;
  };
  const outletLoad = (id: string) => Math.min(...Array.from(downstream.get(id) ?? [], load));
  const clear: StationRates = {},
    meter: StationRates = {},
    hold: StationRates = {},
    pace: StationRates = {};
  for (const d of f.nodes) {
    if (!driveLabel[d.kind]) continue;
    const pressure = outletLoad(d.id);
    if (d.kind === 'source') {
      const supplied = [...(downstream.get(d.id) ?? [])].every((id) => load(id) >= 1 && outletLoad(id) >= 1);
      meter[d.id] = pressure >= 2 ? 0.25 : supplied ? 0.5 : 1;
      hold[d.id] = pressure >= 2 || supplied ? 0 : 1;
      pace[d.id] = hold[d.id];
      continue;
    }
    if (d.kind === 'robot') {
      // The nominal trajectory already meets the joint-speed ceiling.
      if (pressure >= 1 && !f.state.units[d.id].job) hold[d.id] = 0.85;
      pace[d.id] = hold[d.id] ?? 1;
      continue;
    }
    clear[d.id] = 1.25;
    meter[d.id] = d.kind === 'conveyor' && pressure >= 1 ? 0.8 : clear[d.id];
    hold[d.id] = d.kind === 'conveyor' && pressure >= 1 ? 0.65 : clear[d.id];
    const u = f.state.units[d.id];
    const incoming = [...(upstream.get(d.id) ?? [])].some((id) => {
      const input = f.state.units[id];
      return !input.stopped && !input.repair && (!!input.active || !!input.job || input.queue.length > 0);
    });
    // A carrier with an assigned return or rework destination can only use that specific outlet.
    const target = u.active?.nextStops?.[0];
    const outlet = target && f.state.units[target] ? load(target) : pressure;
    const hasWork = !!u.active || u.queue.length > 0 || !!u.returnLeft || incoming;
    // Keep completing work at an occupied receiver. A stopped receiver permits a deeper reduction.
    pace[d.id] =
      d.kind === 'conveyor'
        ? hold[d.id]
        : !hasWork
          ? 1
          : outlet === Infinity && !u.returnLeft
            ? 0.85
            : outlet >= 1 && !u.returnLeft
              ? 1.1
              : 1.25;
  }
  return [{}, clear, meter, hold, pace];
}

function productProgress(f: Factory, machines: Device[]) {
  return machines.reduce((sum, d) => {
    const u = f.state.units[d.id];
    return sum + u.completed + (u.active ? 1 - u.remaining / u.duration : 0);
  }, 0);
}

function planningSnapshot(f: Factory) {
  const s = f.get_state();
  s.rng = (Math.imul(s.t + 1, 2654435761) ^ 0x6c8e9cf5) >>> 0;
  for (const u of Object.values(s.units)) delete u.nextInspection;
  return s;
}

function physicalWindow(
  f: Factory,
  w: Weights,
  action: Action,
  rates: StationRates,
  ticks: number,
  sample?: () => void,
) {
  const s = f.state,
    { good, energy, scrap } = s;
  for (let i = 0; i < WINDOW; i++) {
    if (!f.settled()) f.tick(action, i < ticks ? rates : undefined);
    sample?.();
  }
  s.lastGood = s.good - good;
  s.lastEnergy = s.energy - energy;
  s.lastScrap = s.scrap - scrap;
  return observation(f, w);
}

// The trained model has three line controls. Matched twin runs isolate the effect of local commands.
function correctForRates(
  base: number[],
  neutral: number[],
  local: number[],
  current: number[],
  limit: ForecastLimit,
) {
  const corrected = base.map((v, i) => {
    const x = v + local[i] - neutral[i];
    if (i === 19 || i === 20) return x;
    if (i === 13 || i === 14 || i === 18) return Math.max(0, Math.min(1, x));
    return Math.max(0, x);
  });
  return constrainForecast(corrected, current, limit, 0);
}

export function dispatchForecast(
  f: Factory,
  w: Weights,
  previous: number[],
  x: number[],
  actions: Action[],
  context: number[],
  limits: ForecastLimit[],
  decision?: Decision,
) {
  const rates = decision?.rates;
  const ticks = decision ? Math.min(WINDOW, decision.t + WINDOW - f.state.t) : 0;
  if (!rates || !Object.values(rates).some((r) => r !== 1) || ticks <= 0 || !actions.length)
    return rollout(w, previous, x, actions, context, limits);
  const snapshot = planningSnapshot(f);
  const trial = new Factory(f.p, snapshot, f.layout);
  const neutral = physicalWindow(trial, w, actions[0], {}, ticks);
  trial.set_state(snapshot);
  const local = physicalWindow(trial, w, actions[0], rates, ticks);
  const first = correctForRates(
    predict(w, previous, x, actions[0], context, limits[0]),
    neutral,
    local,
    x,
    limits[0],
  );
  const tail = limits.slice(1).map((l) => ({
    ...l,
    available: Math.max(0, l.available - first[8]),
    deliverable: Math.max(0, l.deliverable - first[8]),
  }));
  return [first, ...rollout(w, x, first, actions.slice(1), context, tail)];
}

// Price each station schedule on the same two physical windows, followed by two learned windows.
// Only the first window is applied to the real line. Each candidate gets identical fresh process noise.
function chooseStationRates(
  f: Factory,
  w: Weights,
  context: number[],
  actions: Action[],
  model: number[],
  x: number[],
  limit: ForecastLimit,
) {
  const start = planningSnapshot(f);
  const trial = new Factory(f.p, start, f.layout);
  const belts = trial.nodes.filter((d) => d.kind === 'conveyor');
  const machines = trial.nodes.filter((d) => ['cnc', 'assembly', 'injection', 'inspection'].includes(d.kind));
  const progress = productProgress(trial, machines);
  let winner: StationRates = {},
    best = -Infinity,
    estimate = model[8],
    neutral: number[] | undefined;
  for (const rates of stationCandidates(f)) {
    trial.set_state(start);
    const s = trial.state;
    let congestion = 0,
      earlyDelivery = 0;
    const history: number[][] = [];
    for (let k = 0; k < 2; k++) {
      history.push(
        physicalWindow(trial, w, actions[k], rates, WINDOW, () => {
          for (const d of belts) {
            const u = s.units[d.id];
            congestion +=
              Math.max(0, (u.stillLoads ?? 0) - 1) +
              0.45 * Math.max(0, u.queue.length + Number(!!u.active) - 1);
          }
          earlyDelivery += s.good - start.good;
        }),
      );
    }
    const future = rollout(w, history[0], history[1], actions.slice(2), context, forecastLimits(trial, 2));
    const score =
      4 * (s.good - start.good) +
      earlyDelivery / (2 * WINDOW) +
      1.4 * (productProgress(trial, machines) - progress) +
      future.reduce((n, o) => n + o[8] - 0.045 * o[0] - 0.25 * o[10], 0) -
      congestion / WINDOW -
      0.2 * (s.energy - start.energy);
    neutral ??= history[0];
    if (score > best) {
      winner = rates;
      estimate = correctForRates(model, neutral, history[0], x, limit)[8];
      best = score;
    }
  }
  return { rates: winner, estimate };
}
// The controller reads only the completed windows. The following tick owns the actual outcome.
export function controlledTick(f: Factory, w: Weights, context: number[], clock: WindowClock) {
  const s = f.state,
    dispatch = s.dispatch;
  if (s.t % WINDOW === 0) {
    const x = observation(f, w);
    if (dispatch?.enabled && s.good < f.p.order) {
      const limits = forecastLimits(f, 4);
      const { actions } = cem(w, clock.previous, x, f.p.seed + s.t, 4, 24, 3, context, limits);
      const action = actions[0];
      const stopped = f.nodes.some(
        (d) =>
          ['cnc', 'assembly', 'injection'].includes(d.kind) &&
          (s.units[d.id].stopped || s.units[d.id].repair),
      );
      const limited = stopped && x[0] >= 2 && action[0] > 0.15;
      if (limited) action[0] = 0.15;
      const model = predict(w, clock.previous, x, action, context, limits[0]);
      const settings =
        dispatch.scope === 'line'
          ? { estimate: model[8] }
          : chooseStationRates(f, w, context, actions, model, x, limits[0]);
      dispatch.current = { t: s.t, action: [...action], ...settings, startGood: s.good, limited };
      s.action = action;
    }
    clock.previous = x;
    clock.anchor = [s.good, s.energy, s.scrap];
  }
  f.tick(s.action, dispatch?.enabled ? dispatch.current?.rates : undefined);
  if (s.t % WINDOW === 0) {
    s.lastGood = s.good - clock.anchor[0];
    s.lastEnergy = s.energy - clock.anchor[1];
    s.lastScrap = s.scrap - clock.anchor[2];
    if (dispatch?.current && s.t - dispatch.current.t === WINDOW) {
      dispatch.last = { ...dispatch.current, actual: s.good - dispatch.current.startGood };
      delete dispatch.current;
    }
  }
}
export function acceptanceLine() {
  const p = machineTendingDemo();
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
  }
  return new Factory(p);
}
export function compareDispatch(
  start: Factory,
  w: Weights,
  clock: WindowClock,
  acceptance = false,
  limit = 1800,
  includeLine = false,
) {
  const context = layoutContext(start.p, start.layout);
  const policies = includeLine ? (['fixed', 'line', 'stations'] as const) : (['fixed', 'stations'] as const);
  return policies.map((policy) => {
    const automatic = policy !== 'fixed';
    const f = new Factory(start.p, start.state, start.layout);
    const c = structuredClone(clock);
    enableDispatch(f, automatic, policy === 'line' ? 'line' : undefined);
    const s = f.state,
      t0 = s.t,
      energy0 = s.energy;
    let peakWip = s.created - s.good - s.scrap,
      stopPeak = 0,
      windows = 0,
      error = 0,
      accumulationSeconds = 0;
    if (acceptance) f.inspectNext('QC-01', 'rework');
    let scrapQueued = false;
    while (s.t - t0 < limit && !f.settled()) {
      if (acceptance) {
        if (s.t === 110) f.setStopped('CNC-02', true);
        if (s.t === 155) f.setStopped('CNC-02', false);
        if (s.reworks && !scrapQueued) {
          f.inspectNext('QC-01', 'scrap');
          scrapQueued = true;
        }
      }
      controlledTick(f, w, context, c);
      if (f.nodes.some((d) => d.kind === 'conveyor' && (s.units[d.id].stillLoads ?? 0) >= 2))
        accumulationSeconds++;
      const wip = s.created - s.good - s.scrap;
      peakWip = Math.max(peakWip, wip);
      if (s.units['CNC-02']?.stopped) stopPeak = Math.max(stopPeak, wip);
      const last = s.dispatch?.last;
      if (last && last.t + WINDOW === s.t) {
        windows++;
        error += Math.abs(last.estimate - last.actual);
      }
      f.check();
    }
    return {
      automatic,
      policy,
      acceptance,
      start: t0,
      end: s.t,
      limit,
      settled: f.settled(),
      delivery: s.deliveredAt ?? null,
      target: f.p.order,
      created: s.created,
      good: s.good,
      scrap: s.scrap,
      reworks: s.reworks ?? 0,
      wip: s.created - s.good - s.scrap,
      peakWip,
      accumulationSeconds,
      stopPeak,
      kWh: s.energy - energy0,
      freeTrays: Object.values(s.trayPools ?? {}).reduce((n, x) => n + x.length, 0),
      windows,
      mae: windows ? error / windows : null,
    };
  });
}
