import { specs, type Device, type Point } from './project';
import { coveredEnd, onCell, turnAt } from './vehicle';

export type XYZ = [number, number, number];
export const partRadius = 0.1;
export const partHalfHeight = 0.06;
// Dimensions in metres. The carrier has a locating boss, a seating face and a lifting flange.
export const carrierSeat = 0.012;
export const carrierNeck = 0.12;
export const carrierRadius = 0.134;
export const carrierLipBase = 0.064;
export const carrierHeight = 0.073;
export interface WorkStops {
  inlet?: number;
  outlet?: number;
}
export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const between = (a: XYZ, b: XYZ, t: number): XYZ => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];
export const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
export const distance = (a: XYZ, b: XYZ) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export function scales(d: Device): XYZ {
  const s = specs[d.kind];
  return [(d.width * d.scale) / s[3], (d.height * d.scale) / s[5], (d.depth * d.scale) / s[4]];
}
export function world(d: Device, xyz: XYZ, origin: Point = [d.x, d.z]): XYZ {
  const [sx, sy, sz] = scales(d),
    r = (d.yaw * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  return [
    origin[0] + c * xyz[0] * sx + s * xyz[2] * sz,
    xyz[1] * sy,
    origin[1] - s * xyz[0] * sx + c * xyz[2] * sz,
  ];
}
export function local(d: Device, xyz: XYZ): XYZ {
  const [sx, sy, sz] = scales(d),
    r = (d.yaw * Math.PI) / 180,
    x = xyz[0] - d.x,
    z = xyz[2] - d.z;
  return [(x * Math.cos(r) - z * Math.sin(r)) / sx, xyz[1] / sy, (x * Math.sin(r) + z * Math.cos(r)) / sz];
}
export const deckHeight = 0.875;
export const raised = ([x, y, z]: XYZ, height: number): XYZ => [x, y + height, z];
export const blankPitch = 0.244;
export const shuttleClearance = 0.018;
export function feedDimensions(d: Device) {
  const [sx, sy, sz] = scales(d);
  const deck = deckHeight * sy;
  const x = d.palletCount ? 0.35 * sx : Math.max(0.1 * sx, -1.1 * sx + 2 * blankPitch + 0.132);
  return {
    x,
    deck,
    left: -1.1 * sx,
    right: 1.1 * sx,
    rawZ: -0.54 * sz,
    rawLeft: x - 2 * blankPitch - 0.13,
    bankZ: 0.51 * sz,
    rawBed: deck + 0.095,
    shelf: deck + shuttleClearance,
    beam: deck + 0.095 + 0.435,
    depth: 1.7 * sz,
  };
}
export const assemblyDeck = 1.02;
export const assemblyLane = 0.26;
export const pressGuideBottom = 1.475;
export const pressClearance = 0.012;
export const cncLane = 1.68;
export const cncDoorway = { halfWidth: 0.698, headerY: 2.072, headerBack: 1.0625, sealBack: 0.9845 };
export const storeLane = 1.15;
export function conveyorSurface(d: Device, t: number): XYZ {
  if (d.section === '转弯') {
    const a = (t * Math.PI) / 2;
    return [-1.8 + 2 * Math.sin(a), deckHeight, -1 + 2 * (1 - Math.cos(a))];
  }
  return [(t - 0.5) * 4, deckHeight + (d.section === '倾斜' ? t * 0.65 : 0), 0];
}
export function conveyorFits(d: Device, carrier: boolean) {
  const [sx, , sz] = scales(d);
  // On a quarter turn the transverse roller axis rotates from local Z to local X.
  const span = 0.86 * (d.section === '转弯' ? Math.min(sx, sz) : sz);
  const required = 2 * (carrier ? carrierRadius : partRadius) + 0.02;
  return span >= required && distance(support(d, 0), support(d, 1)) >= required;
}

// The parameter of a stretched quarter circle is an angle. Accumulation and drive speed use metres.
export function conveyorDistances(d: Device, stops: WorkStops = {}) {
  const start = stops.inlet ?? 0,
    end = stops.outlet ?? 1;
  const samples = d.section === '转弯' ? 64 : 1;
  const distances = [0];
  let last = support(d, start);
  for (let i = 1; i <= samples; i++) {
    const next = support(d, mix(start, end, i / samples));
    distances.push(distances[i - 1] + distance(last, next));
    last = next;
  }
  return distances;
}
export function conveyorPoint(
  d: Device,
  f: number,
  stops: WorkStops = {},
  distances: number[],
  entry?: XYZ,
): XYZ {
  let t = clamp01(f);
  if (distances.length > 2 && t > 0 && t < 1) {
    const metres = t * distances.at(-1)!;
    let lo = 0,
      hi = distances.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (distances[mid] < metres) lo = mid;
      else hi = mid;
    }
    t = (lo + (metres - distances[lo]) / (distances[hi] - distances[lo])) / (distances.length - 1);
  }
  const point = support(d, mix(stops.inlet ?? 0, stops.outlet ?? 1, t));
  if (entry) {
    const inlet = support(d, stops.inlet ?? 0);
    const blend = Math.min(1, Math.max(0.12, (1.6 * distance(entry, inlet)) / distances.at(-1)!));
    if (f < blend) {
      const weight = 1 - smooth(f / blend);
      for (let i = 0; i < 3; i++) point[i] += (entry[i] - inlet[i]) * weight;
    }
  }
  return point;
}
// All support surfaces are expressed in the original model's local metres.
function surface(d: Device, t: number): XYZ {
  switch (d.kind) {
    case 'transfer':
      return [(t - 0.5) * 1.4, deckHeight, 0];
    case 'conveyor':
      return conveyorSurface(d, t);
    case 'cnc':
      return [mix(-0.7, 0.7, t), deckHeight, cncLane];
    case 'warehouse':
      return [mix(-2.4, 2.4, t), deckHeight, storeLane];
    case 'agv':
      return [mix(-0.75, 0.75, t), deckHeight, 0];
    case 'inspection':
      return [mix(-0.825, 0.825, t), deckHeight, 0];
    case 'source':
      return [mix(-1.1, 1.1, t), deckHeight, 0];
    case 'sink':
      return [mix(-1.05, 1.05, t), deckHeight, 0];
    case 'injection':
      return [mix(-0.82, 0.82, t), deckHeight, 1.02];
    case 'assembly':
      return [mix(-0.9, 0.9, t), assemblyDeck, assemblyLane];
    case 'stacker':
      return [mix(-0.6, 0.6, t), deckHeight, 0.65];
    default:
      return [0, 0, 0];
  }
}
export function support(d: Device, t: number, origin?: Point): XYZ {
  if (d.vehicleRole)
    return d.vehicleRole === 'turn' ? turnAt(d, clamp01(t)).point : onCell(d, (clamp01(t) - 0.5) * d.width);
  const c = world(d, surface(d, clamp01(t)), origin);
  c[1] += partHalfHeight;
  return c;
}
export function stationPoint(d: Device, t: number, entry?: XYZ, stops: WorkStops = {}): XYZ {
  t = clamp01(t);
  const start = stops.inlet ?? 0;
  const end = stops.outlet ?? 1;
  const inlet = support(d, start),
    outlet = support(d, end);
  if (t < 0.12 && entry) return between(entry, inlet, smooth(t / 0.12));
  const f = clamp01((t - 0.12) / 0.88);
  if (d.kind === 'cnc') {
    const front = support(d, 0.5);
    const chuck = world(d, [0, 1.065, 0.02]);
    chuck[1] += partHalfHeight;
    if (f < 0.18) return between(inlet, front, smooth(f / 0.18));
    if (f < 0.86) return between(chuck, front, cncShuttle(t));
    return between(front, outlet, smooth((f - 0.86) / 0.14));
  }
  if (d.kind === 'inspection' || d.kind === 'assembly') {
    const mid = support(d, 0.5);
    return f < 0.3
      ? between(inlet, mid, smooth(f / 0.3))
      : f < 0.7
        ? mid
        : between(mid, outlet, smooth((f - 0.7) / 0.3));
  }
  return support(d, mix(start, end, f));
}
export function assemblyPress(t: number) {
  const f = clamp01((t - 0.12) / 0.88);
  return smooth((f - 0.34) / 0.12) - smooth((f - 0.52) / 0.12);
}
export function assemblyObstruction(d: Device, workpiece: boolean, carrier: boolean) {
  const height = Math.max(
    workpiece ? 2 * partHalfHeight + (carrier ? carrierSeat : 0) : 0,
    carrier ? carrierHeight : 0,
  );
  if (height + pressClearance > (pressGuideBottom - assemblyDeck) * scales(d)[1])
    return '压头下方净高不足，载荷留在装配台入口';
}
export function cncCycle(t: number) {
  const f = clamp01((t - 0.12) / 0.88);
  const stroke = (start: number, end: number) => smooth((f - start) / (end - start));
  // The table parks inside before the leaves move. The cutter retracts before the guard opens.
  return {
    shuttle: 1 - stroke(0.18, 0.36) + stroke(0.68, 0.86),
    doorClosed: stroke(0.36, 0.435) - stroke(0.605, 0.68),
    cut: clamp01((f - 0.45) / 0.14),
  };
}
export function cncShuttle(t: number) {
  return cncCycle(t).shuttle;
}
export function cncGuardObstruction(d: Device, workpiece: boolean, carrier: boolean) {
  const [sx, sy, sz] = scales(d);
  const radius = carrier ? carrierRadius : partRadius;
  if (cncDoorway.halfWidth * sx < radius) return '防护门开口过窄，工件留在机外';
  if ((cncDoorway.sealBack - 0.02) * sz < radius) return '机内深度不足，工件会挡住关门位置';
  // The shuttle rises as it travels in. Check the payload as its trailing edge clears the header.
  const headroom = (r: number) => {
    const extension = clamp01((cncDoorway.headerBack - r / sz - 0.02) / (cncLane - 0.02));
    return (cncDoorway.headerY - mix(1.065, deckHeight, extension)) * sy;
  };
  if (
    (workpiece && 2 * partHalfHeight + (carrier ? carrierSeat : 0) > headroom(partRadius)) ||
    (carrier && carrierHeight > headroom(carrierRadius))
  )
    return '门楣净高不足，工件留在机外';
}
export interface Box2 {
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  top: number;
  base: number;
}
function box(
  d: Device,
  x: number,
  z: number,
  w: number,
  depth: number,
  top: number,
  base = 0,
  rotation = 0,
): Box2 {
  const [px, , pz] = world(d, [x, 0, z]),
    [sx, sy, sz] = scales(d);
  return {
    x: px,
    z: pz,
    hx: (w * sx) / 2,
    hz: (depth * sz) / 2,
    yaw: (d.yaw * Math.PI) / 180 + rotation,
    top: top * sy,
    base: base * sy,
  };
}
// Bounds of an annular sector, before applying the individual device scales and yaw.
function bendBox(d: Device, i: number, segments: number, inner: number, outer: number, top: number) {
  const start = (i * Math.PI) / (2 * segments),
    end = ((i + 1) * Math.PI) / (2 * segments);
  const x0 = -1.8 + inner * Math.sin(start),
    x1 = -1.8 + outer * Math.sin(end);
  const z0 = 1 - outer * Math.cos(start),
    z1 = 1 - inner * Math.cos(end);
  return box(d, (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, top);
}
// Conservative floor envelopes. Overhead and flat markings do not obstruct a cart on the floor.
export function envelopes(d: Device): Box2[] {
  const s = specs[d.kind];
  if (d.vehicleRole) {
    const shape = [box(d, 0, 0, s[3], s[4], s[5])];
    if (d.vehicleRole === 'body' || d.vehicleRole === 'dispatch') {
      const portion = (coveredEnd * s[3]) / d.width,
        side = d.vehicleRole === 'body' ? -1 : 1;
      shape.push(
        box(d, (side * (s[3] + portion)) / 2, 0, portion, (3.44 * s[4]) / d.depth, (3.15 * s[5]) / d.height),
      );
    }
    return shape;
  }
  switch (d.kind) {
    case 'marking':
      return [];
    case 'light':
    case 'pipe':
    case 'vent':
      return [box(d, 0, 0, s[3], s[4], s[5], s[5] * 0.72)];
    case 'frame':
      return [-1, 1].map((k) => box(d, k * (s[3] / 2 - 0.13), 0, 0.24, s[4], s[5]));
    case 'agv':
      return [box(d, 0, 0, 1.5, 0.9, 0.875)];
    case 'source': {
      const h = feedDimensions(d),
        [sx, sy, sz] = scales(d);
      const fixture = (x: number, z: number, width: number, depth: number, top: number, base: number) =>
        box(d, x / sx, z / sz, width / sx, depth / sz, top / sy, base / sy);
      const front = h.x + 0.14;
      return [
        box(d, 0, 0, s[3], s[4], deckHeight),
        fixture((h.rawLeft + front) / 2, h.rawZ, front - h.rawLeft, 0.28, h.rawBed + 0.17, h.deck),
        fixture(h.x - 2 * blankPitch, h.rawZ, 0.248, 0.25, h.rawBed + 0.626, h.rawBed + 0.15),
        fixture(h.x - 2 * blankPitch, h.rawZ, 0.16, 0.285, h.rawBed + 0.248, h.rawBed + 0.13),
        fixture(h.x, h.rawZ / 2, 0.396, 0.24 - h.rawZ, h.beam + 0.049, h.beam - 0.076),
        ...[-1, 1].map((side) => fixture(h.x + 0.173 * side, h.rawZ - 0.083, 0.046, 0.052, h.beam, h.deck)),
        fixture(h.x, h.rawZ / 2, 0.14, 0.36 - h.rawZ, h.beam - 0.06, h.deck + 0.073),
        ...(d.palletCount
          ? [fixture(h.x, h.bankZ, 0.45, 0.27, h.shelf + d.palletCount * carrierHeight + 0.09, h.deck)]
          : []),
      ];
    }
    case 'cnc': {
      const body = [box(d, 0, 0, 3.16, 2.19, 2.6), box(d, 0, 1.42, 1.4, 0.9, deckHeight)];
      return body;
    }
    case 'warehouse':
      return [box(d, 0, 0, 4.78, 1.6, 3.5), box(d, 0, storeLane, 4.78, 0.5, deckHeight)];
    case 'injection':
      return [box(d, 0, 0, s[3], s[4], s[5]), box(d, 0, 1.02, 1.64, 0.43, deckHeight)];
    case 'conveyor': {
      if (d.section !== '转弯') return [box(d, 0, 0, 4, 0.89, d.section === '倾斜' ? 1.65 : 1.02)];
      return Array.from({ length: 24 }, (_, i) => bendBox(d, i, 24, 2 - 0.48, 2 + 0.48, 1.02));
    }
    default:
      return [box(d, 0, 0, s[3], s[4], s[5])];
  }
}
export function overlap(a: Box2, b: Box2, margin = 0): boolean {
  if (a.top <= b.base + 0.01 || b.top <= a.base + 0.01) return false;
  const dx = b.x - a.x,
    dz = b.z - a.z;
  for (const angle of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    const project = (q: Box2) =>
      q.hx * Math.abs(Math.cos(q.yaw - angle)) + q.hz * Math.abs(Math.sin(q.yaw - angle));
    if (Math.abs(dx * Math.cos(angle) - dz * Math.sin(angle)) >= project(a) + project(b) + margin - 1e-7)
      return false;
  }
  return true;
}
export function inside(b: Box2, p: XYZ, radius: number) {
  const dx = p[0] - b.x,
    dz = p[2] - b.z,
    c = Math.cos(b.yaw),
    s = Math.sin(b.yaw);
  return (
    p[1] + radius > b.base &&
    p[1] - radius < b.top &&
    Math.abs(c * dx - s * dz) < b.hx + radius &&
    Math.abs(s * dx + c * dz) < b.hz + radius
  );
}
