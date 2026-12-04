import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Kit } from '../../../simulation-core/vehicle';
import { amber, bar, box, cyl, ink, mesh, orange, paint, rubber, silver, steel, type Mat } from './primitives';

const enamel = paint('#397791'),
  bright = paint('#83adba'),
  windowTint = paint('#365361'),
  lamp = paint('#e9eee2'),
  rearLamp = paint('#aa382e'),
  trim = paint('#48575c'),
  seatCloth = paint('#6d655b');
// A section in vehicle coordinates; +X is the front and Z spans the two sides.
function section(g: T.Group, m: Mat, points: number[][], z: number, depth: number) {
  const path = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  return mesh(g, new T.ExtrudeGeometry(path, { depth, bevelEnabled: false }), m, 0, 0, z);
}
function shell(g: T.Group) {
  // Skid bearers support the sills until the wheels are fitted.
  for (const z of [-0.61, 0.61]) {
    box(g, silver, 0, -0.16, z, 4.55, 0.13, 0.16);
    for (const x of [-1.32, 1.32]) box(g, trim, x, 0.095, z, 0.24, 0.6, 0.19);
  }
  for (const x of [-1.6, 1.6]) box(g, ink, x, -0.16, 0, 0.17, 0.12, 1.44);
  box(g, trim, -0.14, 0.44, 0, 3.53, 0.11, 1.55, true);
  section(
    g,
    enamel,
    [
      [1.06, 0.77],
      [1.0, 0.93],
      [1.95, 0.87],
      [2.19, 0.72],
      [2.15, 0.6],
      [1.84, 0.68],
    ],
    -0.84,
    1.68,
  );
  section(
    g,
    enamel,
    [
      [-2.18, 0.62],
      [-2.13, 0.88],
      [-1.72, 1.0],
      [-1.49, 0.96],
      [-1.63, 0.75],
    ],
    -0.85,
    1.7,
  );
  section(
    g,
    enamel,
    [
      [-1.06, 1.48],
      [-0.87, 1.57],
      [0.39, 1.56],
      [0.52, 1.49],
      [0.36, 1.46],
      [-0.89, 1.46],
    ],
    -0.68,
    1.36,
  );
  for (const side of [-1, 1]) {
    const z = side * 0.885;
    box(g, enamel, 0, 0.4, z, 2.19, 0.14, 0.12, true);
    for (const x of [-1.38, 1.39]) {
      const outline: number[][] = [];
      for (let i = 0; i <= 14; i++) {
        const a = (Math.PI * i) / 14;
        outline.push([x + 0.405 * Math.cos(a), 0.355 + 0.405 * Math.sin(a)]);
      }
      for (let i = 14; i >= 0; i--) {
        const a = (Math.PI * i) / 14;
        outline.push([x + 0.48 * Math.cos(a), 0.355 + 0.48 * Math.sin(a)]);
      }
      section(g, enamel, outline, z - 0.05, 0.1);
    }
    const pt = (x: number, y: number, w: number) => [x, y, w * side];
    bar(g, enamel, pt(1.08, 0.87, 0.85), pt(0.43, 1.51, 0.64), 0.093);
    bar(g, enamel, pt(-1.58, 0.88, 0.84), pt(-0.99, 1.5, 0.65), 0.12);
    bar(g, ink, pt(-0.27, 0.83, 0.86), pt(-0.27, 1.5, 0.68), 0.085);
    box(g, bright, -0.12, 0.86, z, 2.2, 0.045, 0.04);
    box(g, lamp, 2.09, 0.755, side * 0.6, 0.16, 0.063, 0.35, true);
    box(g, rearLamp, -2.12, 0.79, side * 0.62, 0.1, 0.071, 0.36, true);
  }
  box(g, enamel, 2.13, 0.5, 0, 0.17, 0.19, 1.76, true);
  box(g, ink, 2.223, 0.49, 0, 0.022, 0.115, 0.93, true);
  box(g, enamel, -2.16, 0.51, 0, 0.15, 0.19, 1.77, true);
  box(g, trim, -2.242, 0.5, 0, 0.024, 0.1, 0.36);
}
function windscreen(g: T.Group, front: boolean) {
  const x1 = front ? 1.05 : -1.58,
    x2 = front ? 0.42 : -0.98;
  const points = [x1, 0.91, -0.82, x1, 0.91, 0.82, x2, 1.487, 0.638, x2, 1.487, -0.638];
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setIndex(front ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  mesh(g, geo, windowTint, 0, 0, 0);
}
function moduleShape(g: T.Group, k: Kit) {
  switch (k) {
    case 'harness':
      for (const z of [-0.64, 0.64]) {
        bar(g, orange, [-1.55, 0.52, z], [1.42, 0.52, z], 0.041);
        bar(g, ink, [0.4, 0.52, z], [0.7, 0.6, 0], 0.034);
      }
      break;
    case 'cockpit':
      box(g, trim, 0.72, 0.85, 0, 0.44, 0.26, 1.57, true);
      box(g, ink, 0.54, 1.003, 0.18, 0.05, 0.16, 0.37);
      cyl(g, rubber, 0.43, 0.87, -0.43, 0.28, 0.045, 'x');
      break;
    case 'glass':
      windscreen(g, true);
      windscreen(g, false);
      break;
    case 'marriage':
      for (const x of [-1.38, 1.39]) {
        cyl(g, steel, x, 0.35, 0, 0.09, 1.69, 'z');
        box(g, ink, x, 0.34, 0, 0.51, 0.14, 1.29, true);
        for (const z of [-0.77, 0.77]) cyl(g, silver, x, 0.35, z, 0.23, 0.09, 'z');
      }
      box(g, silver, -1.33, 0.36, 0, 0.61, 0.32, 0.67, true);
      for (const z of [-0.61, 0.61]) box(g, ink, 0, 0.3, z, 2.68, 0.095, 0.12);
      break;
    case 'battery':
      box(g, silver, 0, 0.235, 0, 2.26, 0.17, 1.22, true);
      for (const x of [-0.83, -0.42, 0, 0.42, 0.83]) box(g, trim, x, 0.15, 0, 0.027, 0.025, 1.21);
      box(g, orange, 0.97, 0.34, 0.42, 0.19, 0.065, 0.11);
      break;
    case 'seats':
      for (const z of [-0.4, 0.4]) {
        box(g, seatCloth, 0.17, 0.64, z, 0.57, 0.2, 0.48, true);
        const back = box(g, seatCloth, -0.11, 0.87, z, 0.16, 0.49, 0.49, true);
        back.rotation.z = -0.13;
        box(g, trim, -0.15, 1.18, z, 0.17, 0.16, 0.25, true);
      }
      box(g, seatCloth, -0.92, 0.67, 0, 0.55, 0.22, 1.43, true);
      box(g, seatCloth, -1.15, 0.87, 0, 0.19, 0.42, 1.42, true);
      break;
    case 'doors':
      for (const side of [-1, 1])
        for (const [x, len] of [
          [0.47, 1.14],
          [-0.57, 0.89],
        ]) {
          const z = side * 0.86;
          const low = box(g, enamel, x, 0.645, z, len, 0.425, 0.09, true);
          low.rotation.x = side * 0.035;
          const poly =
            x > 0
              ? [
                  [-0.12, 0.888],
                  [1.025, 0.888],
                  [0.42, 1.445],
                  [-0.12, 1.445],
                ]
              : [
                  [-1.41, 0.888],
                  [-0.2, 0.888],
                  [-0.2, 1.445],
                  [-0.92, 1.445],
                ];
          const points = poly.flatMap(([xx, y]) => [xx, y, side * (0.856 - (y - 0.888) * 0.32)]);
          const geo = new T.BufferGeometry();
          geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
          geo.setIndex(side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
          geo.computeVertexNormals();
          mesh(g, geo, windowTint, 0, 0, 0);
          box(g, bright, x - len * 0.3, 0.81, z + side * 0.052, 0.145, 0.03, 0.024, true);
          if (x > 0) {
            bar(g, trim, [0.83, 0.9, z], [0.78, 0.96, z + side * 0.117], 0.052);
            box(g, enamel, 0.76, 0.968, z + side * 0.145, 0.19, 0.11, 0.13, true);
          }
        }
      break;
    case 'wheels':
      for (const x of [-1.38, 1.39])
        for (const side of [-1, 1]) {
          const z = side * 0.85;
          cyl(g, rubber, x, 0.35, z, 0.69, 0.235, 'z');
          cyl(g, trim, x, 0.35, z + side * 0.116, 0.48, 0.023, 'z');
          for (let i = 0; i < 7; i++) {
            const a = (i * Math.PI * 2) / 7;
            bar(
              g,
              steel,
              [x, 0.35, z + side * 0.144],
              [x + 0.215 * Math.cos(a), 0.35 + 0.215 * Math.sin(a), z + side * 0.136],
              0.045,
            );
          }
          cyl(g, silver, x, 0.35, z + side * 0.151, 0.135, 0.034, 'z');
        }
      break;
  }
}
// Bake colors into one draw call per moving component. Geometry is shared between vehicles.
const shapes = new Map<string, T.BufferGeometry>();
const finish = new T.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.48,
  roughness: 0.38,
  side: T.DoubleSide,
});
export function vehicleMesh(k: Kit | 'body', jig = false) {
  const key = jig ? 'jig-' + k : k;
  if (!shapes.has(key)) {
    const g = new T.Group();
    if (jig && k !== 'body') {
      const low = k === 'battery' || k === 'marriage';
      const top = {
        battery: -0.205,
        marriage: -0.098,
        doors: 0.43,
        wheels: 0,
        harness: 0.49,
        cockpit: 0.718,
        glass: 0.91,
        seats: 0.53,
      }[k];
      const xs =
        k === 'cockpit'
          ? [0.62, 0.86]
          : k === 'glass'
            ? [-1.54, 1.02]
            : k === 'seats'
              ? [-0.92, 0.19]
              : k === 'doors'
                ? [-0.62, 0.44]
                : [-1.0, 1.0];
      for (const z of [-0.64, 0.64]) {
        box(g, silver, 0, -0.213, z, 3.76, 0.026, 0.15);
        for (const x of xs) {
          box(g, trim, x, (-0.2 + top) / 2, z, 0.12, Math.max(0.015, top + 0.2), 0.1);
          if (!low) box(g, rubber, x, top - 0.025, z, 0.24, 0.05, 0.27);
        }
      }
      for (const x of [-1.6, 1.6]) box(g, amber, x, -0.18, 0, 0.12, 0.055, 1.57);
      if (k === 'wheels') {
        for (const x of [-1.38, 1.39])
          for (const side of [-1, 1]) {
            const z = side * 0.85;
            box(g, steel, x, -0.088, z, 0.56, 0.18, 0.28);
            for (const step of [-0.16, 0.16]) cyl(g, amber, x + step, 0.006, z, 0.082, 0.31, 'z');
          }
      }
    } else if (k === 'body') shell(g);
    else moduleShape(g, k);
    g.updateMatrixWorld(true);
    const pieces: T.BufferGeometry[] = [];
    g.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      for (const attr of Object.keys(geo.attributes))
        if (attr !== 'position' && attr !== 'normal') geo.deleteAttribute(attr);
      const count = geo.getAttribute('position').count,
        c = (o.material as T.MeshStandardMaterial).color;
      const rgb = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) rgb.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new T.BufferAttribute(rgb, 3));
      pieces.push(geo);
    });
    shapes.set(key, mergeGeometries(pieces)!);
    for (const geo of pieces) geo.dispose();
  }
  const m = new T.Mesh(shapes.get(key)!, finish);
  m.castShadow = m.receiveShadow = true;
  return m;
}
