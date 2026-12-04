import type { Action, Factory, Part } from './engine';
import { drawingIds } from './spacers';
import type { Device, Project } from './project';
import { stationRate, type StationRates } from './stationRates';

const groups = ['feed', 'datum', 'transfer', 'grind', 'wash', 'gauge', 'agv', 'warehouse', 'sink', 'other'];
export const featureNames = [
  ...drawingIds.flatMap((id) => [
    ...['remaining', 'released', 'releaseIn', 'priority', 'toA', 'toB', 'inRework'].map((n) => id + '.' + n),
    ...groups.flatMap((group) => [id + '.' + group + '.loads', id + '.' + group + '.progress']),
  ]),
  ...['A', 'B'].flatMap((lane) =>
    ['tool370', 'setupLeft', 'repair', 'cycle', 'setupTime', 'ready', 'target370'].map((n) => lane + '.' + n),
  ),
  'emptyTrays',
  'gaugeBusy',
  'cartReturn',
  'washTime',
  'gaugeTime',
  'qcStopped',
  'outStopped',
  'cartCharge',
];
export const actionNames = [
  'release',
  'spindle',
  'transport',
  'sourceRate',
  'grindA',
  'grindB',
  'washRate',
  'cartRate',
];
const layouts = new WeakMap<Project, ReturnType<typeof stations>>();
function stations(p: Project) {
  const mills = p.devices
    .filter((d) => d.spacerOperation === 'grind')
    .sort((a, b) => a.id.localeCompare(b.id));
  const inlet = mills.map((m) =>
    p.devices.find((d) => d.kind === 'conveyor' && p.links.some(([a, b]) => a === d.id && b === m.id)),
  );
  const role = (name: Device['spacerOperation']) => p.devices.find((d) => d.spacerOperation === name);
  // Optimistic travel time after a device discharges. Ignore queues, failures,
  // setup, dwell at interfaces and return trips when bounding a forecast.
  const minimum = (d: Device) =>
    d.kind === 'source'
      ? 2
      : Math.max(
          1,
          Math.floor(
            (0.94 *
              d.cycle *
              (d.kind === 'cnc' ? 0.67 : ['transfer', 'agv', 'conveyor'].includes(d.kind) ? 0.6 : 1)) /
              1.25,
          ),
        );
  const byId = new Map(p.devices.map((d) => [d.id, d]));
  const feed = role('feed'),
    datum = role('datum'),
    wash = role('wash'),
    gauge = role('gauge');
  const sink = p.devices.find((d) => d.kind === 'sink');
  const splitter = p.devices.find(
    (d) => d.sorting && inlet.every((belt) => belt && p.links.some(([a, b]) => a === d.id && b === belt.id)),
  );
  const reaches = (from: Device, to: Device) => {
    const seen = new Set([from.id]);
    for (const id of seen) {
      if (id === to.id) return true;
      for (const [a, b] of p.links) if (a === id) seen.add(b);
    }
    return false;
  };
  const shippingCarts = p.devices.filter(
    (d) => d.kind === 'agv' && gauge && sink && reaches(gauge, d) && reaches(d, sink),
  );
  const cart = shippingCarts[0];
  const trainedLayout = !!(
    feed &&
    datum &&
    wash &&
    gauge &&
    cart &&
    sink &&
    splitter &&
    mills.length === 2 &&
    new Set(inlet).size === 2 &&
    inlet.every(Boolean) &&
    [feed, datum, wash, gauge].every(
      (op) => p.devices.filter((d) => d.spacerOperation === op.spacerOperation).length === 1,
    ) &&
    shippingCarts.length === 1 &&
    [feed, sink].every((op) => p.devices.filter((d) => d.kind === op.kind).length === 1) &&
    reaches(feed, datum) &&
    reaches(datum, splitter) &&
    mills.every((m) => reaches(m, wash)) &&
    reaches(wash, gauge) &&
    reaches(gauge, cart) &&
    reaches(cart, sink)
  );
  const tail = new Map(p.devices.filter((d) => d.kind === 'sink').map((d) => [d.id, 0]));
  for (let pass = 0; pass < p.devices.length; pass++) {
    let changed = false;
    for (const [from, to] of p.links) {
      const arrival = (tail.get(to) ?? Infinity) + minimum(byId.get(to)!);
      if (arrival < (tail.get(from) ?? Infinity)) {
        tail.set(from, arrival);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { mills, inlet, tail, feed, wash, gauge, cart, sink, splitter, trainedLayout };
}
export function spacerStations(p: Project) {
  let result = layouts.get(p);
  if (!result) {
    result = stations(p);
    layouts.set(p, result);
  }
  return result;
}
export function supportsSpacerForecast(p: Project) {
  return p.product === 'gearbox-spacer' && spacerStations(p).trainedLayout;
}
export function waiting(f: Factory) {
  const k = spacerStations(f.p);
  return k.inlet.map((d, i) => {
    const u = f.state.units[d!.id],
      mill = f.state.units[k.mills[i].id];
    return u.queue.length + Number(!!u.active && u.remaining === 0) + mill.queue.length;
  });
}
export function deliveries(f: Factory) {
  return drawingIds.map((id) =>
    f.p.orders!.reduce(
      (sum, o) => sum + (o.drawing === id ? (f.state.delivered?.['order-' + o.id] ?? 0) : 0),
      0,
    ),
  );
}
export function spacerInput(f: Factory, action: Action = f.state.action, rates?: StationRates) {
  const k = spacerStations(f.p),
    s = f.state,
    orders = f.p.orders!;
  const x: number[] = [],
    allowed: number[] = [],
    caps = [[], [], [], []] as number[][],
    w = waiting(f);
  const open = new Set(
    f.nodes
      .filter(
        (d) => !s.units[d.id].stopped && s.units[d.id].repair <= 48 && !f.layout.obstructed.includes(d.id),
      )
      .map((d) => d.id),
  );
  const paths = new Map(orders.map((o) => [o.id, f.productionRoutes.reachable(open, o.sortDestinations)]));
  for (const id of drawingIds) {
    const list = orders.filter((o) => o.drawing === id),
      loads = groups.map(() => [0, 0]);
    let pending = 0,
      available = 0,
      next = 480,
      priority = 0,
      routeA = 0,
      routeB = 0,
      rework = 0;
    const possible = [0, 0, 0, 0];
    const admit = (earliest: number, count: number) =>
      possible.forEach((_, i) => {
        if (earliest <= (i + 1) * 12) possible[i] += count;
      });
    for (const o of list) {
      const count = o.quantity - (s.delivered?.['order-' + o.id] ?? 0);
      if (count <= 0) continue;
      const inFlight =
        (s.issued?.['order-' + o.id] ?? 0) -
        (s.rejected?.['order-' + o.id] ?? 0) -
        (s.delivered?.['order-' + o.id] ?? 0);
      const parent = orders.find((p) => p.id === o.afterOrder);
      const enabled = !parent || (s.delivered?.['order-' + parent.id] ?? 0) >= parent.quantity;
      const release = enabled ? Math.max(0, o.release - s.t) : 480;
      next = Math.min(next, release);
      pending += count;
      if (paths.get(o.id)!.has(k.feed!.id))
        admit(Math.max(0, o.release - s.t) + (k.tail.get(k.feed!.id) ?? Infinity), count - inFlight);
      if (release > 0) continue;
      available += count;
      priority = Math.max(priority, o.priority);
      const dest = Object.values(o.sortDestinations ?? {});
      if (dest.includes(k.inlet[0]!.id)) routeA += count;
      if (dest.includes(k.inlet[1]!.id)) routeB += count;
    }
    for (const d of f.nodes) {
      const u = s.units[d.id],
        group = groups.indexOf(d.spacerOperation ?? d.kind);
      const add = (part: Part, progress: number) => {
        if (part.spacer?.drawing !== id) return;
        const v = loads[group < 0 ? groups.length - 1 : group];
        v[0]++;
        v[1] = Math.max(v[1], progress);
        if (part.reworkStation) rework++;
        const path = paths.get(part.order!);
        if (
          open.has(d.id) &&
          path?.has(part.nextStops?.at(-1) ?? part.transferTo ?? d.id) &&
          !(part.nextStops ?? []).some((to) => !open.has(to)) &&
          part.spacer.result !== '隔离'
        ) {
          const tail = part.reworkStation ? 0 : (k.tail.get(d.id) ?? Infinity);
          admit(tail + (u.active === part ? Math.floor(u.remaining / 1.25) : 0), 1);
        }
      };
      if (u.active) add(u.active, 1 - u.remaining / Math.max(1, u.duration));
      for (const part of u.queue) add(part, part.belt ?? 0);
    }
    x.push(pending, available, next, priority, routeA, routeB, rework, ...loads.flat());
    possible.forEach((n, i) => caps[i].push(Math.min(pending, n)));
    allowed.push(Math.min(pending, possible[3]));
  }
  for (const [i, m] of k.mills.entries()) {
    const u = s.units[m.id];
    x.push(
      +(u.toolDrawing === 'GS-370'),
      u.setup?.left ?? 0,
      u.stopped ? 120 : u.repair,
      m.cycle,
      m.setupSeconds ?? 36,
      w[i],
      +((u.active ?? u.queue[0])?.spacer?.drawing === 'GS-370'),
    );
  }
  const qc = s.units[k.gauge!.id],
    cart = s.units[k.cart!.id];
  x.push(
    Object.values(s.trayPools ?? {}).reduce((v, p) => v + p.length, 0),
    Number(!!qc.active),
    cart.returnLeft ?? 0,
    k.wash!.cycle,
    k.gauge!.cycle,
    Number(!!qc.stopped),
    Number(!!s.units[k.sink!.id].stopped),
    cart.charge,
  );
  const a = [...action, ...[k.feed!, ...k.mills, k.wash!, k.cart!].map((d) => stationRate(d, rates))];
  return { x, a, allowed, caps };
}
type Dense = { w: number[][]; b: number[] };
export interface SpacerWeights {
  schema: string;
  features: string[];
  actions: string[];
  mean: number[];
  std: number[];
  actionMean: number[];
  actionStd: number[];
  encoder: Dense;
  transition: Dense;
  head: Dense;
}
export interface SpacerOutlook {
  bins: number[][];
  queues: number[];
}
const affine = (l: Dense, x: number[]) =>
  l.b.map((bias, i) => l.w[i].reduce((v, c, j) => v + c * x[j], bias));
export function predictSpacer(weights: SpacerWeights, input: ReturnType<typeof spacerInput>): SpacerOutlook {
  const norm = (v: number[], m: number[], s: number[]) =>
    v.map((a, i) => Math.max(-6, Math.min(6, (a - m[i]) / s[i])));
  const z = affine(weights.encoder, norm(input.x, weights.mean, weights.std)).map(Math.tanh);
  const future = affine(weights.transition, [
    ...z,
    ...norm(input.a, weights.actionMean, weights.actionStd),
  ]).map((v, i) => Math.tanh(v + z[i]));
  const raw = affine(weights.head, future).map((v) => Math.max(0, v));
  const delivered = [0, 0];
  const bins = Array.from({ length: 4 }, (_, i) =>
    drawingIds.map((_, j) => {
      const count = Math.min(Math.max(0, input.caps[i][j] - delivered[j]), raw[2 * i + j]);
      delivered[j] += count;
      return count;
    }),
  );
  const queues = input.x.some((v, i) => featureNames[i].endsWith('.remaining') && v > 0)
    ? raw.slice(8)
    : [0, 0];
  return { bins, queues };
}
