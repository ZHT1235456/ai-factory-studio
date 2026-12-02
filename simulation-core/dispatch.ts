import { Factory, WINDOW, type Action } from './engine';
import { cem, predict, type Weights } from './model';
import { layoutContext } from './layoutContext';
import { machineTendingDemo } from './project';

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
      const action = cem(w, clock.previous, x, f.p.seed + s.t, 4, 24, 3, context).actions[0];
      const stopped = f.nodes.some(
        (d) =>
          ['cnc', 'assembly', 'injection'].includes(d.kind) &&
          (s.units[d.id].stopped || s.units[d.id].repair),
      );
      const limited = stopped && x[0] >= 2 && action[0] > 0.15;
      if (limited) action[0] = 0.15;
      const estimate = Math.min(f.p.order - s.good, predict(w, clock.previous, x, action, context)[8]);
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
