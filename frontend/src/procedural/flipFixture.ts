import * as T from 'three';
import type { Device } from '../../../simulation-core/project';
import { flipPivot, palletDock, scales, partRadius } from '../../../simulation-core/geometry';
import { amber, box, cyl, group, ink, silver, steel, teal } from './primitives';

export function flipFixture(g: T.Group, d: Device) {
  const [sx, sy, sz] = scales(d);
  const dock = group(g, 'palletDock', ...palletDock);
  const trunnion = group(g, 'flipFixture', ...flipPivot);
  for (const [frame, height, width, depth, gap] of [
    [dock, palletDock[1] * sy, 0.41, 0.39, 0],
    [trunnion, flipPivot[1] * sy, 0.58, 0.32, 0.14],
  ] as const) {
    frame.scale.set(1 / sx, 1 / sy, 1 / sz);
    const top = height - gap;
    box(frame, ink, 0, -height + 0.026, 0, width, 0.052, depth, true);
    box(frame, silver, 0, -height + top / 2, 0, width * 0.56, top, depth * 0.59);
    box(frame, steel, 0, -gap - 0.025, 0, width, 0.05, depth, true);
  }
  for (const sign of [-1, 1]) {
    // The stops register the outside of the carrier flange. The centre is open to the gripper.
    box(dock, ink, sign * 0.162, 0.013, -0.107, 0.039, 0.026, 0.07, true);
    box(trunnion, silver, sign * 0.253, -0.064, 0, 0.072, 0.152, 0.12, true);
    cyl(trunnion, ink, sign * 0.253, 0, 0, 0.092, 0.072, 'x');
  }
  const rotor = group(trunnion, 'turnRotor');
  cyl(trunnion, teal, -0.319, 0, 0, 0.088, 0.062, 'x');
  cyl(trunnion, ink, -0.352, 0, 0, 0.076, 0.008, 'x');
  for (const sign of [-1, 1]) {
    const jaw = group(rotor, 'turnJaw' + sign, sign * partRadius, 0, 0);
    cyl(jaw, steel, sign * 0.062, 0, 0, 0.022, 0.106, 'x');
    box(jaw, teal, sign * 0.012, 0, 0, 0.024, 0.015, 0.045, true);
    // An asymmetric index tab makes the half-turn visible from outside the cell.
    box(rotor, amber, sign * 0.225, 0.022, 0, 0.015, 0.012, 0.037);
  }
}
