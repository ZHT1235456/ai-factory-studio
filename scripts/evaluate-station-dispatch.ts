import { acceptanceLine, controlledTick, enableDispatch, windowClock } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import { layoutContext } from '../simulation-core/layoutContext';
import weights from '../experiments/circulation-v4-cpu/weights.json';

// Reproduce with: npx tsx scripts/evaluate-station-dispatch.ts
const seeds = [609, 412, 809, 531, 731];
const results = [];
for (const outage of [false, true]) {
  for (const seed of seeds) {
    const project = acceptanceLine().p;
    project.seed = seed;
    for (const policy of ['line', 'stations'] as const) {
      const f = new Factory(project),
        s = f.state;
      const ctx = layoutContext(f.p, f.layout),
        clock = windowClock(f, weights);
      enableDispatch(f, true, policy === 'line' ? 'line' : undefined);
      let error = 0,
        windows = 0,
        inputBeltLoadSeconds = 0,
        wipSeconds = 0;
      while (s.t < 2500 && !f.settled()) {
        if (outage && s.t === 110) f.setStopped('CNC-02', true);
        if (outage && s.t === 155) f.setStopped('CNC-02', false);
        controlledTick(f, weights, ctx, clock);
        f.check();
        const input = s.units['CV-01'];
        inputBeltLoadSeconds += input.queue.length + Number(!!input.active);
        wipSeconds += s.created - s.good - s.scrap;
        const last = s.dispatch?.last;
        if (last && last.t + 12 === s.t) {
          windows++;
          error += Math.abs(last.estimate - last.actual);
        }
      }
      if (!f.settled() || s.good !== 20)
        throw Error('工单未完成 ' + JSON.stringify({ outage, seed, policy }));
      results.push({
        outage,
        seed,
        policy,
        good: s.good,
        deliverySeconds: s.deliveredAt,
        settledSeconds: s.t,
        pileSeconds: Object.fromEntries(
          f.nodes.filter((d) => d.kind === 'conveyor').map((d) => [d.id, s.units[d.id].pileSeconds]),
        ),
        inputBeltLoadSeconds,
        wipSeconds,
        kWh: s.energy,
        forecastMAE: error / windows,
        windows,
      });
    }
  }
}
console.log(
  JSON.stringify(
    {
      order: 20,
      yield: 1,
      randomFailures: false,
      sourceCycleSeconds: 7,
      outageStation: 'CNC-02',
      outageInterval: [110, 155],
      controlWindowSeconds: 12,
      pileDefinition: '同一辊道至少两个载荷在连续两个仿真秒的位置相同，累计计秒。',
      results,
    },
    null,
    2,
  ),
);
