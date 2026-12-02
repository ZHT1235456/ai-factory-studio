import * as T from 'three';
import { cncDoorway } from '../../../simulation-core/geometry';
import { box, cyl, glass, group, ink, mesh, rubber, silver, steel, type Mat } from './primitives';

const leafWidth = 0.75;
const travel = 0.71;
export function guardLeafCenter(side: number, closed: number) {
  return side * (leafWidth / 2 + travel * (1 - closed));
}

function roundedProfile(w: number, h: number, y: number, r: number) {
  const p = new T.Shape(),
    x = -w / 2,
    b = y - h / 2,
    right = w / 2,
    top = y + h / 2;
  p.moveTo(x + r, b);
  p.lineTo(right - r, b);
  p.quadraticCurveTo(right, b, right, b + r);
  p.lineTo(right, top - r);
  p.quadraticCurveTo(right, top, right - r, top);
  p.lineTo(x + r, top);
  p.quadraticCurveTo(x, top, x, top - r);
  p.lineTo(x, b + r);
  p.quadraticCurveTo(x, b, x + r, b);
  p.closePath();
  return p;
}

export function cncGuard(g: T.Group, paint: Mat) {
  const skin = roundedProfile(leafWidth - 0.004, 1.458, 1.352, 0.008);
  skin.holes.push(roundedProfile(0.65, 0.986, 1.475, 0.05), roundedProfile(0.18, 0.068, 0.847, 0.019));
  const seal = roundedProfile(0.666, 1.002, 1.475, 0.055);
  seal.holes.push(roundedProfile(0.616, 0.952, 1.475, 0.035));
  const extrude = (shape: T.Shape, depth: number) =>
    new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 5 });
  const sheet = extrude(skin, 0.037),
    glazingSeal = extrude(seal, 0.009);
  const pane = new T.ShapeGeometry(roundedProfile(0.644, 0.98, 1.475, 0.047), 5);

  // A continuous overhead track and recessed sill span the two sheet-metal pockets.
  box(g, paint, 0, 2.236, 0.965, 3.12, 0.112, 0.3, true);
  box(g, steel, 0, 2.106, 1.045, 2.99, 0.014, 0.053).name = 'guardTrack';
  box(g, paint, 0, cncDoorway.headerY + 0.063, cncDoorway.headerBack + 0.0175, 3.1, 0.126, 0.035);
  box(g, steel, 0, 0.595, 1.005, 3.04, 0.05, 0.172).name = 'guardSill';
  for (const z of [0.964, 1.048]) box(g, silver, 0, 0.626, z, 2.99, 0.012, 0.012);

  for (const side of [-1, 1]) {
    // The channel between the pocket back and front is empty over the full leaf stroke.
    box(g, ink, side * 1.13, 1.375, 0.918, 0.86, 1.8, 0.028);
    box(g, paint, side * 1.13, 1.375, 1.08, 0.86, 1.8, 0.032).name = 'guardFascia' + side;
    box(g, paint, side * 1.539, 1.375, 1.0, 0.042, 1.8, 0.19);
    box(g, rubber, side * (cncDoorway.halfWidth + 0.009), 1.35, 1.057, 0.018, 1.46, 0.012);
    box(g, rubber, side * 1.49, 1.38, 1.003, 0.032, 0.2, 0.081);

    const leaf = group(g, 'guardLeaf' + side, guardLeafCenter(side, 0), 0, 0);
    mesh(leaf, sheet, paint, 0, 0, 0.985);
    mesh(leaf, glazingSeal, rubber, 0, 0, 1.022);
    mesh(leaf, pane, glass, 0, 0, 1.021);
    box(
      leaf,
      rubber,
      -side * (leafWidth / 2 - 0.002),
      1.352,
      cncDoorway.sealBack + 0.0195,
      0.004,
      1.458,
      0.039,
    );
    // The finger pull is recessed so it clears the fascia when the leaf enters its pocket.
    box(leaf, ink, 0, 0.847, 0.976, 0.19, 0.08, 0.014);
    box(leaf, steel, 0, 0.869, 0.991, 0.148, 0.009, 0.018);
    for (const x of [-0.23, 0.23]) {
      box(leaf, steel, x, 2.11, 1.003, 0.034, 0.079, 0.012);
      cyl(leaf, steel, x, 2.145, 1.021, 0.016, 0.044, 'z');
      cyl(leaf, ink, x, 2.145, 1.036, 0.064, 0.02, 'z').name = 'guardRoller' + Math.sign(x);
    }
  }
}
