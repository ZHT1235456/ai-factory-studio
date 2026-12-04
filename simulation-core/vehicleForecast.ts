import type { Factory, Action } from './engine';
import { kitNames, mainStages, type VehicleRole } from './vehicle';
import { stationRate, type StationRates } from './stationRates';
import type { Device, Project } from './project';

const roles: VehicleRole[] = [...mainStages, 'turn', 'repair'];
const groups = ['occupied', 'workLeft', 'travelLeft', 'fault', 'kitAtNest', 'cycle', 'rate'] as const;
export const vehicleFeatures = [
  ...roles.flatMap((r) => groups.map((g) => r + '.' + g)),
  ...kitNames.flatMap((k) =>
    ['workLeft', 'laneLeft', 'stock', 'stopped', 'sourceRate', 'laneRate'].map((n) => k + '.supply.' + n),
  ),
  'pendingCars',
  'bodyWip',
  'starvedCars',
  'releaseIn',
];
const cache = new WeakMap<Project, Map<string, Device>>();
function indexed(p: Project) {
  let known = cache.get(p);
  if (!known) {
    known = new Map();
    for (const d of p.devices) if (d.vehicleRole) known.set(d.vehicleRole + (d.vehicleKit ?? ''), d);
    cache.set(p, known);
  }
  return known;
}
export function vehicleWaiting(f: Factory) {
  return f.vehicleLine!.cells.reduce(
    (n, d) => n + Number(f.state.units[d.id].reason?.startsWith('缺料') === true),
    0,
  );
}
export function vehicleInput(f: Factory, action: Action = f.state.action, rates?: StationRates) {
  const s = f.state,
    line = f.vehicleLine!,
    m = indexed(f.p),
    x: number[] = [];
  const caps = [0, 0, 0, 0];
  for (const role of roles) {
    const d = m.get(role),
      u = d && s.units[d.id];
    if (!d || !u) {
      x.push(0, 0, 0, 1, 0, 0, 0);
      continue;
    }
    x.push(
      +!!u.active,
      u.remaining,
      u.move ? (1 - u.move.progress) * u.move.duration : 0,
      u.stopped || line.blocked.has(d.id) ? 120 : u.repair,
      +!!u.sideKit,
      d.cycle,
      stationRate(d, rates),
    );
    if (u.active?.car) {
      // Use only unavoidable processing at the end of the line; queues and travel can add time.
      const car = u.active.car;
      let earliest = 0;
      for (let i = car.step; i < mainStages.length; i++) {
        const next = m.get(mainStages[i]);
        if (!next) {
          earliest = Infinity;
          break;
        }
        const unit = s.units[next.id];
        if (unit.stopped || line.blocked.has(next.id)) {
          earliest = Infinity;
          break;
        }
        earliest += (d.id === next.id ? u.remaining : Math.max(2, 0.94 * next.cycle - 0.5)) / 1.55;
      }
      caps.forEach((_, i) => {
        if (earliest <= (i + 1) * 12) caps[i]++;
      });
    }
  }
  for (const k of kitNames) {
    const src = m.get('kitSource' + k),
      lane = m.get('kitLane' + k);
    const a = src && s.units[src.id],
      b = lane && s.units[lane.id];
    x.push(
      a?.remaining ?? 0,
      b?.remaining ?? 0,
      Number(!!a?.active) + Number(!!b?.active),
      +(!src || !lane || !!a?.stopped || !!b?.stopped || !!a?.repair || !!b?.repair),
      src ? stationRate(src, rates) : 0,
      lane ? stationRate(lane, rates) : 0,
    );
  }
  const pending = f.p.order - s.good,
    wip = s.created - s.good - s.scrap;
  x.push(pending, wip, vehicleWaiting(f), Math.max(0, (s.nextRelease[m.get('body')?.id ?? ''] ?? 0) - s.t));
  // No newly released body can traverse the default line within 48 seconds.
  // For shortened/custom cycles include an optimistic path through every required operation.
  const minimum = mainStages.reduce(
    (n, k) => n + Math.max(2, 0.94 * (m.get(k)?.cycle ?? Infinity) - 0.5) / 1.55,
    0,
  );
  caps.forEach(
    (n, i) => (caps[i] = Math.min(pending, n + (minimum <= (i + 1) * 12 ? Math.max(0, pending - wip) : 0))),
  );
  return { x, a: [...action], caps, pending };
}
type Dense = { w: number[][]; b: number[] };
export interface CarWeights {
  mean: number[];
  std: number[];
  encoder: Dense;
  transition: Dense;
  head: Dense;
}
export interface CarOutlook {
  bins: number[];
  wait: number;
  wip: number;
}
export function vehiclePredict(w: CarWeights, input: ReturnType<typeof vehicleInput>): CarOutlook {
  if (!input.pending) return { bins: [0, 0, 0, 0], wait: 0, wip: 0 };
  const affine = (l: Dense, x: number[]) => l.b.map((b, i) => l.w[i].reduce((n, c, j) => n + c * x[j], b));
  const x = input.x.map((v, i) => Math.max(-6, Math.min(6, (v - w.mean[i]) / w.std[i])));
  const z = affine(w.encoder, x).map(Math.tanh);
  const latent = affine(w.transition, [...z, ...input.a.map((v) => 2 * v - 1)]).map(Math.tanh);
  const y = affine(w.head, latent);
  let total = 0;
  const bins = input.caps.map((cap, i) => {
    const n = Math.max(0, Math.min(y[i], cap - total));
    total += n;
    return n;
  });
  const wip = Math.max(0, Math.min(input.pending, y[5]));
  return { bins, wait: Math.max(0, Math.min(wip, y[4])), wip };
}
const supported = new WeakMap<Factory, boolean>();
export function supportsVehicleModel(f: Factory) {
  if (!f.vehicleLine) return false;
  if (supported.has(f)) return supported.get(f)!;
  const line = f.vehicleLine,
    m = indexed(f.p);
  const ok =
    line.cells.length === roles.length + 2 * kitNames.length &&
    roles.every((r) => m.has(r)) &&
    kitNames.every((k) => m.has('kitSource' + k) && m.has('kitLane' + k)) &&
    line.cells.every((d) => d.vehicleRole === 'dispatch' || !!line.next.get(d.id)?.length) &&
    line.next.get(m.get('audit')?.id ?? '')?.length === 2 &&
    !line.blocked.size;
  supported.set(f, !!ok);
  return !!ok;
}
export function vehiclePolicy(f: Factory, w: CarWeights, local = true) {
  const rates: StationRates = {};
  if (local) {
    const m = indexed(f.p);
    for (const k of kitNames) {
      const bay = m.get(k)!,
        u = f.state.units[bay.id];
      if (!u.sideKit && u.active) {
        rates[m.get('kitSource' + k)!.id] = 1.25;
        rates[m.get('kitLane' + k)!.id] = 1.25;
      }
    }
  }
  const choices: Action[] = [
    [0.5, 0.5, 0.5],
    [0.35, 0.72, 0.75],
    [0.68, 0.85, 0.8],
    [0.25, 0.48, 0.85],
  ];
  let best = -Infinity,
    selected = choices[0],
    estimate = 0;
  for (const action of choices) {
    const p = vehiclePredict(w, vehicleInput(f, action, rates));
    const cost =
      p.bins.reduce((n, v, i) => n + v * (1 - 0.07 * i), 0) * 3 -
      0.32 * p.wait -
      0.022 * p.wip -
      0.07 * (action[1] ** 2 + action[2] ** 2);
    if (cost > best) {
      best = cost;
      selected = action;
      estimate = p.bins[0];
    }
  }
  return { action: selected, rates, estimate };
}
