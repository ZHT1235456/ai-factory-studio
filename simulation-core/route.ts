import { envelopes, overlap, type Box2 } from './geometry';
import type { Device, Point, Project } from './project';
export const length = (route: Point[]) =>
  route.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - route[i][0], q[1] - route[i][1]), 0);
export function atDistance(route: Point[], fraction: number): Point {
  let dist = length(route) * Math.max(0, Math.min(1, fraction));
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i],
      d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d >= dist && d > 0) return [a[0] + ((b[0] - a[0]) * dist) / d, a[1] + ((b[1] - a[1]) * dist) / d];
    dist -= d;
  }
  return route.at(-1) ?? [0, 0];
}
export function footprint(d: Device, x: number, z: number, pad = 0) {
  const r = (-d.yaw * Math.PI) / 180,
    dx = x - d.x,
    dz = z - d.z;
  return (
    Math.abs(dx * Math.cos(r) + dz * Math.sin(r)) < (d.width * d.scale) / 2 + pad &&
    Math.abs(-dx * Math.sin(r) + dz * Math.cos(r)) < (d.depth * d.scale) / 2 + pad
  );
}
/** Grid A* on the local floor, expanded by the carrier clearance. Empty result means no traversable route. */
export function planRoute(p: Project, d: Device): Point[] {
  const obstacles = p.devices.filter((o) => o.id !== d.id && o.kind !== 'agv').flatMap(envelopes);
  const rad = (d.yaw * Math.PI) / 180;
  const targets: Point[] = d.route.map(([x, z]) => [
    d.x + x * Math.cos(rad) + z * Math.sin(rad),
    d.z - x * Math.sin(rad) + z * Math.cos(rad),
  ]);
  if (!targets.length) return [];
  if (Math.hypot(targets[0][0] - d.x, targets[0][1] - d.z) > 0.001) targets.unshift([d.x, d.z]);
  if (targets.length < 2 || length(targets) < 0.1) return [];
  const body = carrierBox(d, [d.x, d.z]);
  const blocked = (x: number, z: number) => obstacles.some((o) => overlap({ ...body, x, z }, o, -0.012));
  const clear = (a: Point, b: Point) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
    for (let i = 0; i <= n; i++)
      if (blocked(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false;
    return true;
  };
  if (blocked(targets[0][0], targets[0][1])) return [];
  const path: Point[] = [targets[0]],
    grid = 0.5;
  for (let segment = 1; segment < targets.length; segment++) {
    const from = targets[segment - 1],
      to = targets[segment];
    if (clear(from, to)) {
      path.push(to);
      continue;
    }
    const sx = Math.round(from[0] / grid),
      sz = Math.round(from[1] / grid),
      tx = Math.round(to[0] / grid),
      tz = Math.round(to[1] / grid);
    const key = (x: number, z: number) => x + ',' + z;
    const start = key(sx, sz),
      end = key(tx, tz);
    let reached = false;
    const open = [{ x: sx, z: sz, g: 0, f: 0 }],
      prev = new Map<string, string>(),
      best = new Map([[start, 0]]);
    if (blocked(to[0], to[1]) || !clear(from, [sx * grid, sz * grid]) || !clear([tx * grid, tz * grid], to))
      return [];
    while (open.length && best.size < 6000) {
      open.sort((a, b) => b.f - a.f);
      const n = open.pop()!,
        here = key(n.x, n.z);
      if (here === end) {
        reached = true;
        break;
      }
      if (n.g > best.get(here)!) continue;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const x = n.x + dx,
          z = n.z + dz,
          k = key(x, z),
          g = n.g + 1;
        if (g >= (best.get(k) ?? Infinity) || !clear([n.x * grid, n.z * grid], [x * grid, z * grid]))
          continue;
        prev.set(k, here);
        best.set(k, g);
        open.push({ x, z, g, f: g + Math.abs(tx - x) + Math.abs(tz - z) });
      }
    }
    if (!reached) return [];
    const segmentPoints: Point[] = [];
    for (let k = end; k !== start; k = prev.get(k)!) {
      const [x, z] = k.split(',').map(Number);
      segmentPoints.push([x * grid, z * grid]);
    }
    path.push([sx * grid, sz * grid], ...segmentPoints.reverse(), to);
  }
  return path;
}

export function carrierBox(d: Device, p: Point): Box2 {
  return {
    x: p[0],
    z: p[1],
    hx: (d.width * d.scale) / 2,
    hz: (d.depth * d.scale) / 2,
    yaw: (d.yaw * Math.PI) / 180,
    base: 0,
    top: d.height * d.scale * 1.55,
  };
}
