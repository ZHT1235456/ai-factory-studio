import { specs, type Device, type Point } from './project';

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
// All support surfaces are expressed in the original model's local metres.
function surface(d: Device, t: number): XYZ {
  switch (d.kind) {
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
      return [mix(-0.9, 0.9, t), 1.02, 0.26];
    case 'stacker':
      return [mix(-0.6, 0.6, t), deckHeight, 0.65];
    default:
      return [0, 0, 0];
  }
}
export function support(d: Device, t: number, origin?: Point): XYZ {
  const c = world(d, surface(d, clamp01(t)), origin);
  c[1] += partHalfHeight;
  return c;
}
export function stationPoint(d: Device, t: number, entry?: XYZ, stops: WorkStops = {}): XYZ {
  t = clamp01(t);
  const start = d.robotTended ? 0.5 : (stops.inlet ?? 0);
  const end = d.robotTended ? 0.5 : (stops.outlet ?? 1);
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
  if (d.kind === 'inspection') {
    const mid = support(d, 0.5);
    return f < 0.3
      ? between(inlet, mid, smooth(f / 0.3))
      : f < 0.7
        ? mid
        : between(mid, outlet, smooth((f - 0.7) / 0.3));
  }
  return support(d, mix(start, end, f));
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
// Conservative floor envelopes. Overhead and flat markings do not obstruct a cart on the floor.
export function envelopes(d: Device): Box2[] {
  const s = specs[d.kind];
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
    case 'robot':
      return [box(d, 0, 0, 0.79, 0.75, 0.46)];
    case 'cnc':
      return [box(d, 0, 0, 3.16, 2.19, 2.6), box(d, 0, 1.42, 1.4, 0.9, deckHeight)];
    case 'warehouse':
      return [box(d, 0, 0, 4.78, 1.6, 3.5), box(d, 0, storeLane, 4.78, 0.5, deckHeight)];
    case 'injection':
      return [box(d, 0, 0, s[3], s[4], s[5]), box(d, 0, 1.02, 1.64, 0.43, deckHeight)];
    case 'conveyor': {
      if (d.section !== '转弯') return [box(d, 0, 0, 4, 0.89, d.section === '倾斜' ? 1.65 : 1.02)];
      return Array.from({ length: 24 }, (_, i) => {
        const a = conveyorSurface(d, i / 24),
          b = conveyorSurface(d, (i + 1) / 24);
        const wa = world(d, a),
          wb = world(d, b);
        return {
          x: (wa[0] + wb[0]) / 2,
          z: (wa[2] + wb[2]) / 2,
          hx: distance(wa, wb) / 2,
          hz: 0.445 * Math.max(scales(d)[0], scales(d)[2]),
          yaw: Math.atan2(wa[2] - wb[2], wb[0] - wa[0]),
          top: 1.02 * scales(d)[1],
          base: 0,
        };
      });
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

// Robot access excludes the open volume above a work surface, while keeping housings, portals and side rails.
export function armEnvelopes(d: Device): Box2[] {
  const body = envelopes(d),
    [, sy, sz] = scales(d);
  if (d.kind === 'conveyor') {
    return Array.from({ length: 12 }, (_, i) => {
      const a = support(d, i / 12),
        b = support(d, (i + 1) / 12);
      const deck = {
        x: (a[0] + b[0]) / 2,
        z: (a[2] + b[2]) / 2,
        hx: Math.hypot(a[0] - b[0], a[2] - b[2]) / 2,
        hz: 0.43 * sz,
        yaw: Math.atan2(a[2] - b[2], b[0] - a[0]),
        base: 0,
        top: Math.min(a[1], b[1]) - partHalfHeight,
      };
      const rails = [-1, 1].map((side) => ({
        ...deck,
        x: deck.x + side * Math.sin(deck.yaw) * 0.46 * sz,
        z: deck.z + side * Math.cos(deck.yaw) * 0.46 * sz,
        hz: 0.019 * sz,
        top: Math.max(a[1], b[1]) - partHalfHeight + 0.094 * sy,
      }));
      return [deck, ...rails];
    }).flat();
  }
  if (d.kind === 'source' || d.kind === 'sink')
    return [
      { ...body[0], top: deckHeight * sy },
      box(d, 0, -0.54, 1.8, 0.45, d.kind === 'source' ? 1.1 : 0.87),
    ];
  if (d.kind === 'inspection')
    return [
      { ...body[0], top: deckHeight * sy },
      box(d, 0, 0, 1.58, 1.22, 1.925, 1.77),
      ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(d, 0.61 * a, 0.46 * b, 0.07, 0.07, 1.85))),
      box(d, 0, 0, 0.27, 0.27, 1.7, 1.38),
    ];
  if (d.kind === 'assembly') return [{ ...body[0], top: 1.02 * sy }, box(d, 0, -0.36, 1.1, 0.3, 1.84, 1.17)];
  if (d.kind === 'stacker') return [box(d, 0, -0.2, 0.55, 0.28, 3.2), box(d, 0, 0.65, 1.2, 0.46, 0.875)];
  return body;
}
