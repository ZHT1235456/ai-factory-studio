import {
  between,
  clamp01,
  deckHeight,
  distance,
  local,
  partHalfHeight,
  scales,
  smooth,
  world,
  type XYZ,
} from './geometry';
import type { Device } from './project';

// The whole deck is powered. A port can meet either roller face anywhere inside the usable width.
export function transferDock(d: Device, output: boolean, near?: XYZ): XYZ {
  const margin = 0.22 / scales(d)[2],
    limit = Math.max(0, 2.4 - margin);
  const z = near ? Math.max(-limit, Math.min(limit, local(d, near)[2])) : 0;
  const p = world(d, [output ? 0.7 : -0.7, deckHeight, z]);
  p[1] += partHalfHeight;
  return p;
}
export function transferStroke(d: Device, entry: XYZ, exit: XYZ, progress: number) {
  const middle = (at: XYZ): XYZ => {
    const p = world(d, [0, deckHeight, local(d, at)[2]]);
    p[1] += partHalfHeight;
    return p;
  };
  const a = middle(entry),
    b = middle(exit);
  const cross = distance(a, b) > 0.005;
  const lift = 0.028 * scales(d)[1];
  const up = (p: XYZ): XYZ => [p[0], p[1] + lift, p[2]];
  const stages = cross ? [entry, a, up(a), up(b), b, exit] : [entry, exit];
  const speeds = cross ? [0.8, 0.07, 0.65, 0.07, 0.8] : [0.8];
  const spans = speeds.map((v, i) => distance(stages[i], stages[i + 1]) / v);
  const duration = spans.reduce((a, b) => a + b, 0);
  let t = clamp01(progress) * duration;
  let i = 0;
  while (i < spans.length - 1 && t > spans[i]) t -= spans[i++];
  const phase = smooth(t / Math.max(1e-9, spans[i]));
  const raised = cross ? (i === 1 ? phase : i === 2 ? 1 : i === 3 ? 1 - phase : 0) : 0;
  return {
    point: between(stages[i], stages[i + 1], phase),
    raised,
    duration,
    label: cross ? ['进料对中', '链条顶升', '横移到道', '落到辊面', '辊道出料'][i] : '辊道直行',
  };
}
