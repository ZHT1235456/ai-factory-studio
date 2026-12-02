import * as T from 'three';
import {
  box,
  cyl,
  bar,
  tube,
  plate,
  panel,
  steel,
  ink,
  silver,
  amber,
  teal,
  paint,
  type Mat,
} from './primitives';
import type { Device } from '../../../simulation-core/project';
export function facility(g: T.Group, m: Mat, d: Device) {
  switch (d.kind) {
    case 'plc':
      box(g, ink, 0, 0.095, 0, 0.83, 0.17, 0.52);
      box(g, m, 0, 0.985, 0, 0.86, 1.72, 0.54, true);
      box(g, silver, 0, 0.99, 0.279, 0.78, 1.6, 0.03, true);
      panel(g, 0, 1.3, 0.315, 0.25);
      box(g, ink, 0.28, 0.89, 0.325, 0.036, 0.16, 0.043);
      for (let i = 0; i < 7; i++) box(g, ink, 0, 0.37 + i * 0.05, 0.3, 0.46, 0.012, 0.022);
      plate(g, 'PLC', -0.17, 1.62, 0.3, 0.29, 0.08);
      break;
    case 'fence':
      for (const x of [-1.18, 1.18]) {
        box(g, amber, x, 0.8, 0, 0.085, 1.6, 0.08);
        box(g, steel, x, 0.04, 0, 0.21, 0.08, 0.22);
      }
      for (const y of [0.17, 1.5]) box(g, ink, 0, y, 0, 2.39, 0.048, 0.045);
      for (let i = 0; i < 21; i++) box(g, ink, (i - 10) * 0.111, 0.84, 0, 0.013, 1.32, 0.017);
      for (let i = 0; i < 11; i++) box(g, ink, 0, 0.24 + i * 0.115, 0, 2.33, 0.013, 0.016);
      break;
    case 'frame':
      for (const x of [-2.02, 2.02]) {
        box(g, silver, x, 0.06, 0, 0.29, 0.12, 0.39);
        box(g, m, x, 2.03, 0, 0.072, 3.98, 0.25);
        for (const s of [-1, 1]) box(g, silver, x, 2.03, s * 0.13, 0.17, 4.01, 0.042);
      }
      for (const y of [3.62, 4.06]) box(g, silver, 0, y, 0, 4.2, 0.09, 0.17);
      for (let i = 0; i < 8; i++) bar(g, m, [-2 + i * 0.5, 3.65, 0], [-1.5 + i * 0.5, 4.01, 0], 0.056);
      break;
    case 'pipe':
      for (const z of [-0.09, 0.09]) {
        tube(
          g,
          silver,
          [
            [-1.72, 0.24, z],
            [-1.72, 2.53, z],
            [-1.59, 2.78, z],
            [-1.38, 2.8, z],
            [1.5, 2.8, z],
            [1.7, 2.64, z],
          ],
          0.071,
        );
        for (const x of [-1.2, 0, 1.2]) cyl(g, ink, x, 2.8, z, 0.18, 0.05, 'x');
      }
      for (const x of [-1.14, 1.14]) {
        box(g, silver, x, 3.19, -0.02, 0.035, 0.82, 0.04);
        box(g, silver, x, 3.59, -0.15, 0.046, 0.04, 0.31);
        box(g, ink, x, 2.78, 0, 0.06, 0.035, 0.28);
      }
      break;
    case 'light':
      for (const x of [-0.44, 0.44]) bar(g, ink, [x, 3.58, 0], [x, 3.29, 0], 0.019);
      box(g, silver, 0, 3.26, 0, 1.2, 0.09, 0.26, true);
      box(g, paint('#fff5cf', 0, 0.4), 0, 3.2, 0, 1.15, 0.03, 0.22);
      break;
    case 'vent':
      box(g, m, 0, 0.57, 0, 1.78, 0.93, 0.82, true);
      for (let i = 0; i < 12; i++) box(g, ink, (i - 5.5) * 0.13, 0.63, 0.421, 0.056, 0.58, 0.024);
      for (const x of [-0.48, 0.48]) {
        cyl(g, ink, x, 1.05, 0, 0.59, 0.06);
        for (let i = 0; i < 4; i++)
          box(g, silver, x, 1.09, 0, 0.51, 0.02, 0.038).rotation.y = (i * Math.PI) / 4;
      }
      break;
    case 'marking':
      for (let i = 0; i < 8; i++) box(g, m, (i - 3.5) * 0.39, 0.007, 0, 0.29, 0.014, 0.18);
      break;
    case 'camera':
    case 'sensor': {
      const h = d.kind === 'camera' ? 1.58 : 0.75;
      box(g, ink, 0, 0.03, 0, 0.26, 0.06, 0.25);
      cyl(g, silver, 0, h / 2, 0, 0.066, h);
      box(g, ink, 0, h + 0.04, 0, 0.18, 0.15, 0.22, true);
      cyl(g, teal, 0, h + 0.04, 0.13, 0.12, 0.12, 'z');
      break;
    }
  }
}
