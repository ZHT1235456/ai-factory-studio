import { controlledTick, windowClock } from './dispatch';
import { Factory } from './engine';
import { layoutContext } from './layoutContext';
import type { Weights } from './model';
import { sortingDemo } from './project';

// The same two machines, controller, six pallets and initial seed are present in every arm of the comparison.
export function compareSorting(weights: Weights, seed = 609, cycle = 72) {
  const p = sortingDemo();
  p.seed = seed;
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
    if (d.backFace) d.cycle = cycle;
  }
  return ['CNC-02', 'CNC-03', 'auto'].map((mode) => {
    p.orders![0].sortDestinations = mode === 'auto' ? undefined : { 'RB-01': mode };
    const f = new Factory(p),
      s = f.state,
      clock = windowClock(f, weights),
      context = layoutContext(f.p, f.layout);
    let parallelSeconds = 0;
    while (s.t < 5400 && !f.settled()) {
      controlledTick(f, weights, context, clock);
      if (['CNC-02', 'CNC-03'].every((id) => s.units[id].active && s.units[id].remaining > 0))
        parallelSeconds++;
      f.check();
    }
    const arm = s.units['RB-01'];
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
      sorted: arm.sorted ?? {},
      sortWait: arm.sortWaitSeconds ?? 0,
      parallelSeconds,
    };
  });
}
