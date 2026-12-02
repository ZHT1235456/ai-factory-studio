import { Factory, orderCounts, WINDOW, type Action } from './engine';
import { cem, predict, type ForecastLimit, type Weights } from './model';
import { layoutContext } from './layoutContext';
import { edgeKey } from './layout';
import { machineTendingDemo, scheduledOrders } from './project';

export interface Decision {
  t: number;
  action: Action;
  estimate: number;
  startGood: number;
  limited: boolean;
}
export interface DispatchState {
  enabled: boolean;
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
export function enableDispatch(f: Factory, enabled: boolean) {
  f.state.dispatch = { enabled, last: f.state.dispatch?.last };
}
// The controller reads only the completed windows. The following tick owns the actual outcome.
export function controlledTick(f: Factory, w: Weights, context: number[], clock: WindowClock) {
  const s = f.state,
    dispatch = s.dispatch;
  if (s.t % WINDOW === 0) {
    const x = observation(f, w);
    if (dispatch?.enabled && s.good < f.p.order) {
      const limits = forecastLimits(f, 4);
      const action = cem(w, clock.previous, x, f.p.seed + s.t, 4, 24, 3, context, limits).actions[0];
      const stopped = f.nodes.some(
        (d) =>
          ['cnc', 'assembly', 'injection'].includes(d.kind) &&
          (s.units[d.id].stopped || s.units[d.id].repair),
      );
      const limited = stopped && x[0] >= 2 && action[0] > 0.15;
      if (limited) action[0] = 0.15;
      const estimate = predict(w, clock.previous, x, action, context, limits[0])[8];
      dispatch.current = { t: s.t, action: [...action], estimate, startGood: s.good, limited };
      s.action = action;
    }
    clock.previous = x;
    clock.anchor = [s.good, s.energy, s.scrap];
  }
  f.tick();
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
) {
  const context = layoutContext(start.p, start.layout);
  return [false, true].map((automatic) => {
    const f = new Factory(start.p, start.state, start.layout);
    const c = structuredClone(clock);
    enableDispatch(f, automatic);
    const s = f.state,
      t0 = s.t,
      energy0 = s.energy;
    let peakWip = s.created - s.good - s.scrap,
      stopPeak = 0,
      windows = 0,
      error = 0;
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
      stopPeak,
      kWh: s.energy - energy0,
      freeTrays: Object.values(s.trayPools ?? {}).reduce((n, x) => n + x.length, 0),
      windows,
      mae: windows ? error / windows : null,
    };
  });
}
