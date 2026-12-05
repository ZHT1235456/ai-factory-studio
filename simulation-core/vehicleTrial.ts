import { Factory, type Action } from './engine';
import type { Decision } from './dispatch';
import {
  vehicleInput,
  vehiclePolicy,
  vehiclePredict,
  vehicleWaiting,
  type CarWeights,
} from './vehicleForecast';
export function compareVehicles(
  start: Factory,
  w: CarWeights,
  current: Pick<Decision, 'action' | 'rates'> | undefined = start.state.dispatch?.current,
) {
  const candidates = [
    {
      kind: 'current',
      name: '当前控制',
      action: current?.action ?? start.state.action,
      rates: current?.rates,
    },
    { kind: 'fixed', name: '额定节拍', action: [0.5, 0.5, 0.5] as Action, rates: undefined },
    { kind: 'jepa', name: 'JEPA 调度', ...vehiclePolicy(start, w) },
  ];
  return {
    at: start.state.t,
    rows: candidates.map((c) => {
      const f = new Factory(start.p, start.get_state(), start.layout),
        prediction = vehiclePredict(w, vehicleInput(f, c.action, c.rates));
      let wait = 0,
        wip = 0;
      for (let i = 0; i < 48; i++) {
        if (!f.settled()) f.tick(c.action, c.rates);
        wait += vehicleWaiting(f) / 48;
        wip += (f.state.created - f.state.good - f.state.scrap) / 48;
      }
      return {
        name: c.name,
        kind: c.kind,
        action: c.action,
        prediction,
        good: f.state.good - start.state.good,
        wait,
        wip,
        kwh: f.state.energy - start.state.energy,
      };
    }),
  };
}
