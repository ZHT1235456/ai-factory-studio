import type * as T from 'three';
import { scales } from '../../../simulation-core/geometry';
import type { Device } from '../../../simulation-core/project';
import { amber, box, cyl, feet, group, ink, plate, silver, steel, type Mat } from './primitives';

// Longitudinal rollers and two pop-up chains share the same top face.
export function transferTable(g: T.Group, m: Mat, d: Device) {
  const sx = scales(d)[0],
    spacing = 0.083 / sx,
    band = 0.032 / sx;
  feet(g, 1.22, 4.36);
  box(g, ink, 0, 0.33, 0, 1.28, 0.26, 4.57, true);
  for (const side of [-1, 1]) {
    box(g, m, side * 0.66, 0.64, 0, 0.075, 0.21, 4.76);
    box(g, m, 0, 0.73, side * 2.35, 1.4, 0.21, 0.085);
    box(g, amber, 0, 0.83, side * 2.38, 0.34, 0.035, 0.045);
  }
  const n = Math.min(90, Math.max(12, Math.ceil((d.width * d.scale) / 0.075)));
  const spans = Math.min(12, Math.max(1, Math.ceil((d.depth * d.scale) / 1.2)));
  const pitch = 4.64 / spans;
  for (let j = 1; j < spans; j++) box(g, steel, 0, 0.784, j * pitch - 2.32, 1.31, 0.068, 0.035);
  for (let i = 0; i < n; i++) {
    const x = 1.4 * ((i + 0.5) / n - 0.5);
    if (Math.abs(Math.abs(x) - spacing) < band * 0.5 + 0.027 / sx) continue;
    for (let j = 0; j < spans; j++)
      cyl(g, i % 3 ? silver : steel, x, 0.847, (j + 0.5) * pitch - 2.32, 0.056, pitch * 0.97, 'z');
  }
  const chains = group(g, 'liftChains');
  for (const sign of [-1, 1]) {
    const x = sign * spacing;
    box(chains, ink, x, 0.829, 0, band, 0.056, 4.64);
    for (let k = 0; k < 38; k++) box(chains, steel, x, 0.85, (k - 18.5) * 0.12, band, 0.014, 0.072);
    for (const z of [-2.29, 2.29]) cyl(chains, steel, x, 0.791, z, 0.095, band * 1.2, 'x');
  }
  cyl(g, steel, 0.45, 0.51, 2.15, 0.23, 0.35, 'x');
  plate(g, d.id, 0, 0.61, 2.402, 0.72, 0.135);
}
