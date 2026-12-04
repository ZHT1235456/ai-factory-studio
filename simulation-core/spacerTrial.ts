import { Factory, type Action } from './engine';
import { copy, spacerDemo, type WorkOrder } from './project';
import {
  deliveries,
  predictSpacer,
  spacerInput,
  spacerStations,
  supportsSpacerForecast,
  waiting,
  type SpacerWeights,
} from './spacerForecast';

const steady: Action = [0.5, 0.5, 0.5];
export function rushPlans(f: Factory) {
  if (!supportsSpacerForecast(f.p)) throw Error('插单对照需要两条带进料辊道的隔圈精磨支线');
  const existing = f.p.orders ?? [],
    order = existing[0];
  if (
    existing.length !== 1 ||
    order.drawing !== 'GS-350' ||
    (f.state.delivered?.['order-' + order.id] ?? 0) >= order.quantity
  )
    throw Error('当前工单对照需要一张尚未交完的 GS-350 工单');
  const {
    inlet: [a, b],
    splitter,
  } = spacerStations(f.p);
  if (!splitter) throw Error('两条精磨支线须连接同一分流台');
  let id = 'WO-RUSH';
  while (existing.some((o) => o.id === id)) id += '-1';
  const rush: WorkOrder = {
    id,
    drawing: 'GS-370',
    quantity: 8,
    release: f.state.t,
    due: f.state.t + 900,
    priority: 9,
    sortDestinations: { [splitter.id]: b!.id },
  };
  return [
    [{ ...order, sortDestinations: { ...order.sortDestinations, [splitter.id]: a!.id } }, rush],
    [copy(order), { ...rush, afterOrder: order.id }],
  ];
}
export function compareSpacerRush(weights: SpacerWeights, live?: Factory, seed = 609) {
  const p = spacerDemo();
  p.seed = seed;
  const start = live ?? new Factory(p);
  if (!live) while (start.state.good < 10 && start.state.t < 4000) start.tick(steady);
  const snapshot = start.get_state(),
    plans = rushPlans(start),
    startGood = deliveries(start);
  return {
    t: snapshot.t,
    good: snapshot.good,
    live: !!live,
    seed: start.p.seed,
    rows: plans.map((plan, index) => {
      const f = new Factory(start.p, snapshot, start.layout);
      f.reviseOrders(plan);
      const prediction = predictSpacer(weights, spacerInput(f, steady));
      const queue = [0, 0],
        finish: (number | null)[] = [null, null];
      let observed = [0, 0],
        energy48 = 0;
      for (
        let dt = 1;
        dt <= Math.max(48, Math.min(15000, plan.reduce((n, o) => n + o.quantity, 0) * 150 + 400));
        dt++
      ) {
        f.tick(steady);
        if (dt <= 48) waiting(f).forEach((n, i) => (queue[i] += n / 48));
        if (dt === 48) {
          observed = deliveries(f).map((n, i) => n - startGood[i]);
          energy48 = f.state.energy - snapshot.energy;
        }
        plan.forEach((o, i) => {
          if (finish[i] === null && (f.state.delivered?.['order-' + o.id] ?? 0) >= o.quantity)
            finish[i] = f.state.t;
        });
        if (dt >= 48 && f.settled()) break;
      }
      f.check();
      return {
        name: index ? '原单交完再换型' : 'B 线先换型',
        plan,
        prediction,
        observed,
        queue,
        energy48,
        finish,
        late: finish.map((t, i) => (t === null ? null : Math.max(0, t - plan[i].due))),
        end: f.state.t,
        settled: f.settled(),
        setups: spacerStations(f.p).mills.reduce(
          (n, m) => n + (f.state.units[m.id].setups ?? 0) - (snapshot.units[m.id].setups ?? 0),
          0,
        ),
        energy: f.state.energy - snapshot.energy,
        good: f.state.good,
        scrap: f.state.scrap,
      };
    }),
  };
}
