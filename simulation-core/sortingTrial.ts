import { controlledTick, enableDispatch, windowClock } from './dispatch';
import { Factory } from './engine';
import { layoutContext } from './layoutContext';
import type { Weights } from './model';
import { sortingDemo } from './project';

export function compareSorting(weights: Weights, seed = 609, cycle = 72) {
  const p = sortingDemo();
  p.seed = seed;
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
    if (d.finishBore) d.cycle = cycle;
  }
  return ['A-IN', 'B-IN', 'fixed', 'auto'].map((mode) => {
    p.orders![0].sortDestinations = mode === 'A-IN' || mode === 'B-IN' ? { 'TR-01': mode } : undefined;
    const f = new Factory(p),
      s = f.state,
      clock = windowClock(f, weights),
      context = layoutContext(f.p, f.layout);
    enableDispatch(f, mode !== 'fixed');
    let parallelSeconds = 0,
      windows = 0,
      error = 0;
    while (s.t < 5400 && !f.settled()) {
      controlledTick(f, weights, context, clock);
      const last = s.dispatch?.last;
      if (last && last.t + 12 === s.t) {
        windows++;
        error += Math.abs(last.estimate - last.actual);
      }
      if (['CNC-02', 'CNC-03'].every((id) => s.units[id].active && s.units[id].remaining > 0))
        parallelSeconds++;
      f.check();
    }
    const table = s.units['TR-01'];
    return {
      seed,
      cycle,
      mode,
      good: s.good,
      scrap: s.scrap,
      delivery: s.deliveredAt ?? null,
      settled: f.settled(),
      end: s.t,
      trays: s.trayPools!['IN-01'].length,
      sorted: table.sorted ?? {},
      sortWait: table.sortWaitSeconds ?? 0,
      kWh: s.energy,
      forecastMAE: windows ? error / windows : null,
      parallelSeconds,
    };
  });
}
