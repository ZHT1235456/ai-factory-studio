import type { Device } from './project';
import {
  between,
  carrierHeight,
  carrierRadius,
  carrierSeat,
  feedDimensions,
  mix,
  partHalfHeight,
  partRadius,
  smooth,
  type XYZ,
} from './geometry';
export { blankPitch, feedDimensions } from './geometry';

// Coordinates are metres in the station's frame. Blanks, carrier lips and jaw openings keep
// their real dimensions when an operator resizes the surrounding machine.
export const rollerRadius = 0.04;
export type FeedDimensions = ReturnType<typeof feedDimensions>;
export type FeedMode = 'idle' | 'feed' | 'return' | 'pass';
export function feedMode(part?: { id: number; entry?: XYZ } | null): FeedMode {
  if (!part) return 'idle';
  return part.id < 0 ? 'return' : part.entry ? 'pass' : 'feed';
}
export function feedObstruction(d: Device) {
  const h = feedDimensions(d);
  if (h.deck < (d.palletCount ? 0.22 : 0.145)) return '辊道下方没有足够的驱动机构安装空间';
  if (h.rawLeft < h.left || h.right - h.x < 0.2) return '备料带长度不足以容纳待取毛坯和供料口';
  if (
    -h.rawZ < partRadius + (d.palletCount ? carrierRadius : partRadius) + 0.008 ||
    -h.rawZ + partRadius + 0.043 > h.depth / 2
  )
    return '备料带与主辊道之间没有足够的工件净空';
  if (
    d.palletCount &&
    (h.bankZ + carrierRadius + 0.018 > h.depth / 2 ||
      (d.palletCount > 1 && h.bankZ < 2 * carrierRadius + 0.008))
  )
    return '托盘仓与辊道之间没有足够的分盘空间';
}
export function feedWorld(d: Device, [x, y, z]: XYZ): XYZ {
  const yaw = (d.yaw * Math.PI) / 180;
  return [d.x + x * Math.cos(yaw) + z * Math.sin(yaw), y, d.z - x * Math.sin(yaw) + z * Math.cos(yaw)];
}
export function feedLocal(d: Device, [x, y, z]: XYZ): XYZ {
  const yaw = (d.yaw * Math.PI) / 180,
    dx = x - d.x,
    dz = z - d.z;
  return [dx * Math.cos(yaw) - dz * Math.sin(yaw), y, dx * Math.sin(yaw) + dz * Math.cos(yaw)];
}
export function feedSeconds(h: FeedDimensions, mode: FeedMode, startX: number, outletX: number) {
  if (mode === 'pass') return Math.max(2, Math.ceil(Math.abs(outletX - startX) / (0.88 * 2)));
  const stroke = mode === 'feed' ? (outletX - h.x) / 0.32 : (h.x - startX) / 0.42;
  // Smooth strokes reach 1.5 times their average speed. Limit the cross slide and powered rollers.
  return Math.ceil(
    Math.max(3, (1.5 * Math.abs(stroke)) / 2, (1.5 * Math.max(-h.rawZ / 0.17, h.bankZ / 0.22)) / 2),
  );
}
export function feedCycle(
  h: FeedDimensions,
  mode: FeedMode,
  t: number,
  carried: boolean,
  outletX = h.right,
  inlet: XYZ = [h.left, h.deck + partHalfHeight, 0],
) {
  const stroke = (a: number, b: number) => smooth((t - a) / (b - a));
  const pick = h.rawBed + partHalfHeight,
    high = pick + 0.125;
  const seated = h.deck + partHalfHeight + (carried ? carrierSeat : 0);
  const low = h.deck - 0.032;
  let headY = high,
    headZ = h.rawZ,
    grip = 0,
    index = 0,
    drop = 0,
    feedTravel = 0;
  let forkZ = h.bankZ,
    forkY = h.shelf,
    stackLift = 0,
    latch = 0;
  let blank: XYZ = [h.x, pick, h.rawZ],
    tray: XYZ = [h.x, h.shelf, h.bankZ];
  if (mode === 'feed') {
    headZ = mix(h.rawZ, 0, stroke(0.23, 0.4) - stroke(0.76, 0.98));
    headY -=
      (high - pick) * (stroke(0, 0.075) - stroke(0.14, 0.23)) +
      (high - seated) * (stroke(0.4, 0.54) - stroke(0.62, 0.74));
    grip = stroke(0.075, 0.14) - stroke(0.55, 0.62);
    index = stroke(0.31, 0.58);
    // Lower the remaining column only after the outgoing blank clears the magazine bore.
    drop = stroke(0.58, 0.86);
    feedTravel = (outletX - h.x) * stroke(0.68, 1);
    if (t >= 0.54) blank = [h.x + feedTravel, seated, 0];
    else if (t >= 0.14) blank = [h.x, headY, headZ];
    if (carried) {
      forkZ = mix(h.bankZ, 0, stroke(0.055, 0.3) - stroke(0.38, 0.61));
      forkY +=
        (low - h.shelf) * (stroke(0.3, 0.38) - stroke(0.61, 0.74)) +
        carrierHeight * (stroke(0.61, 0.74) - stroke(0.79, 0.96));
      stackLift = carrierHeight * (1 - stroke(0.79, 0.96));
      latch = stroke(0, 0.055) - stroke(0.74, 0.79);
      tray = t < 0.38 ? [h.x, Math.max(h.deck, forkY), forkZ] : [h.x + feedTravel, h.deck, 0];
    }
  } else if (mode === 'return') {
    const along = stroke(0, 0.42);
    feedTravel = (h.x - inlet[0]) * along;
    stackLift = carrierHeight * stroke(0, 0.12);
    latch = stroke(0.12, 0.18) - stroke(0.84, 0.93);
    forkZ = mix(h.bankZ, 0, stroke(0.27, 0.42) - stroke(0.56, 0.82));
    forkY +=
      carrierHeight * (stroke(0, 0.12) - stroke(0.18, 0.27)) +
      (low - h.shelf) * (stroke(0.18, 0.27) - stroke(0.43, 0.55));
    tray =
      t <= 0.42
        ? between([inlet[0], inlet[1] - partHalfHeight, inlet[2]], [h.x, h.deck, 0], along)
        : [h.x, Math.max(h.deck, forkY), forkZ];
  }
  return { mode, blank, tray, headZ, headY, grip, index, drop, forkZ, forkY, stackLift, latch, feedTravel };
}
export type FeedPose = ReturnType<typeof feedCycle>;
