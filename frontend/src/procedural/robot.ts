import * as T from 'three';
import {
  box,
  cyl,
  group,
  hardware,
  ringBolts,
  tube,
  mesh,
  steel,
  ink,
  rubber,
  silver,
  amber,
  type Mat,
} from './primitives';
import { axes, shifts } from '../../../simulation-core/kinematics';
export { forward, inverse, interpolate, limits, home } from '../../../simulation-core/kinematics';
function link(g: T.Object3D, m: Mat, h: number, w: number, z = 0) {
  const s = new T.Shape();
  s.moveTo(-w * 0.48, 0);
  s.quadraticCurveTo(-w * 0.7, h * 0.13, -w * 0.4, h * 0.26);
  s.lineTo(-w * 0.3, h * 0.86);
  s.quadraticCurveTo(0, h * 1.07, w * 0.3, h * 0.86);
  s.lineTo(w * 0.44, h * 0.23);
  s.quadraticCurveTo(w * 0.66, h * 0.04, w * 0.45, 0);
  s.closePath();
  const b = new T.ExtrudeGeometry(s, {
    depth: w * 0.64,
    bevelEnabled: true,
    bevelSize: 0.035,
    bevelThickness: 0.032,
    bevelSegments: 2,
    steps: 1,
  });
  mesh(g, b, m, 0, 0, z - w * 0.32);
}
export function robot(g: T.Group, m: Mat) {
  box(g, ink, 0, 0.074, 0, 0.77, 0.14, 0.74, true);
  hardware(g, 0, 0.15, 0, 0.3, 0.28);
  cyl(g, silver, 0, 0.17, 0, 0.65, 0.11);
  cyl(g, m, 0, 0.24, 0, 0.55, 0.12);
  let parent: T.Object3D = g;
  for (let i = 0; i < 6; i++) {
    const [x, y, z] = shifts[i];
    const j = group(parent, 'joint' + i, x, y, z);
    parent = j;
    if (i === 0) {
      cyl(j, m, 0, 0.08, 0, 0.53, 0.16);
      box(j, m, 0.02, 0.19, 0, 0.39, 0.32, 0.34, true);
    }
    if (i === 1 || i === 2) {
      const r = i === 1 ? 0.32 : 0.27,
        h = i === 1 ? 0.71 : 0.57;
      link(j, m, h, r);
      cyl(j, m, 0, 0.015, 0, r * 1.4, r * 1.13, 'z');
      cyl(j, ink, 0, 0.015, r * 0.59, r * 1.13, 0.05, 'z');
      cyl(j, silver, 0, 0.015, r * 0.69, r * 0.74, 0.03, 'z');
      ringBolts(j, 0, 0.015, r * 0.75, r * 0.44);
      cyl(j, ink, 0, 0.04, -r * 0.78, r * 0.8, 0.19, 'z');
      tube(
        j,
        rubber,
        [
          [-r * 0.6, 0.04, -0.07],
          [-r * 0.73, h * 0.32, -0.1],
          [-r * 0.57, h * 0.72, -0.08],
          [-r * 0.3, h * 0.95, -0.05],
        ],
        0.029,
      );
    }
    if (i === 3) {
      cyl(j, ink, 0, 0.065, 0, 0.2, 0.13);
      cyl(j, m, 0, 0.12, 0, 0.21, 0.05);
    }
    if (i === 4) {
      box(j, m, 0, 0.065, 0, 0.18, 0.15, 0.19, true);
      cyl(j, silver, 0, 0.07, 0.08, 0.17, 0.045, 'z');
    }
    if (i === 5) {
      cyl(j, steel, 0, 0.035, 0, 0.16, 0.07);
      box(j, ink, 0, 0.115, 0, 0.25, 0.1, 0.14, true);
      for (const sign of [-1, 1]) {
        const finger = group(j, 'finger' + sign, sign * 0.085, 0.16, 0);
        box(finger, steel, 0, 0.055, 0, 0.035, 0.11, 0.1);
        box(finger, amber, -sign * 0.015, 0.11, 0, 0.045, 0.035, 0.08);
      }
    }
  }
}
export function pose(g: T.Object3D, q: number[]) {
  for (let i = 0; i < 6; i++) {
    const j = g.getObjectByName('joint' + i);
    if (j) j.rotation[axes[i]] = T.MathUtils.degToRad(q[i]);
  }
}
