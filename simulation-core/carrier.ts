import type { Device, Point } from './project';
import { atDistance } from './route';
import { between, clamp01, smooth, support, type XYZ } from './geometry';
export const loadEnd = 0.18,
  unloadStart = 0.82;
export function carrierPosition(route: Point[], f: number): Point {
  return atDistance(route, clamp01((f - loadEnd) / (unloadStart - loadEnd)));
}
export function loadPosition(d: Device, route: Point[], f: number, entry?: XYZ, exit?: XYZ): XYZ {
  const center = support(d, 0.5, carrierPosition(route, f));
  if (f < loadEnd) return between(entry ?? support(d, 0, route[0]), center, smooth(f / loadEnd));
  if (f > unloadStart)
    return between(
      center,
      exit ?? support(d, 1, route.at(-1)),
      smooth((f - unloadStart) / (1 - unloadStart)),
    );
  return center;
}
