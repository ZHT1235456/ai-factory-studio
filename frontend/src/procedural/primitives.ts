import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
const cube = new T.BoxGeometry(1, 1, 1),
  round = new RoundedBoxGeometry(1, 1, 1, 2, 0.07),
  drum = new T.CylinderGeometry(0.5, 0.5, 1, 20),
  hex = new T.CylinderGeometry(0.5, 0.5, 1, 6);
const sharedGeometry = new Set<T.BufferGeometry>([cube, round, drum, hex]);
export function releaseGeometry(root: T.Object3D) {
  const unique = new Set<T.BufferGeometry>();
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      if (!sharedGeometry.has(o.geometry)) unique.add(o.geometry);
      if (o instanceof T.InstancedMesh) o.dispose();
    }
  });
  for (const geometry of unique) geometry.dispose();
}
const palette = new Map<string, T.MeshStandardMaterial>();
let rough: T.DataTexture | undefined;
function roughness() {
  if (rough) return rough;
  const n = 32,
    a = new Uint8Array(n * n * 4);
  let seed = 69;
  for (let i = 0; i < a.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const v = 202 + (seed % 52);
    a.set([v, v, v, 255], i);
  }
  rough = new T.DataTexture(a, n, n);
  rough.wrapS = rough.wrapT = T.RepeatWrapping;
  rough.needsUpdate = true;
  return rough;
}
export const paint = (color: string, metal = 0.38, roughness = 0.46) => {
  const key = [color, metal, roughness].join('/');
  if (!palette.has(key))
    palette.set(
      key,
      new T.MeshStandardMaterial({
        color,
        metalness: metal,
        roughness,
        roughnessMap: roughness === 1 ? undefined : roughnessMap(),
      }),
    );
  return palette.get(key)!;
};
function roughnessMap() {
  return roughness();
}
export const steel = paint('#afbabd', 0.78, 0.29),
  ink = paint('#28333b', 0.48, 0.48),
  rubber = paint('#252a2d', 0.04, 0.86),
  silver = paint('#788b93', 0.75, 0.36),
  amber = paint('#e6ab43'),
  orange = paint('#e78038'),
  blue = paint('#426581'),
  ivory = paint('#c8ceca'),
  brass = paint('#a3834f', 0.68),
  teal = paint('#258a90'),
  wood = paint('#aa8258', 0.02, 0.9);
export const glass = new T.MeshPhysicalMaterial({
  color: '#749a9f',
  metalness: 0.22,
  roughness: 0.14,
  transparent: true,
  opacity: 0.35,
  depthWrite: false,
  side: T.DoubleSide,
});
export type Mat = T.Material;
export function mesh(
  g: T.Object3D,
  geo: T.BufferGeometry,
  m: Mat,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
) {
  const o = new T.Mesh(geo, m);
  o.position.set(x, y, z);
  o.scale.set(sx, sy, sz);
  o.castShadow = !m.transparent;
  o.receiveShadow = true;
  g.add(o);
  return o;
}
export function box(
  g: T.Object3D,
  m: Mat,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  bevel = false,
) {
  return mesh(g, bevel ? round : cube, m, x, y, z, w, h, d);
}
export function cyl(
  g: T.Object3D,
  m: Mat,
  x: number,
  y: number,
  z: number,
  diam: number,
  h: number,
  axis: 'x' | 'y' | 'z' = 'y',
  bolt = false,
) {
  const o = mesh(g, bolt ? hex : drum, m, x, y, z, diam, h, diam);
  if (axis === 'x') o.rotation.z = Math.PI / 2;
  if (axis === 'z') o.rotation.x = Math.PI / 2;
  return o;
}
export function bar(g: T.Object3D, m: Mat, a: number[], b: number[], diam: number) {
  const v = new T.Vector3(...a),
    w = new T.Vector3(...b),
    delta = w.clone().sub(v);
  const o = mesh(g, drum, m, (v.x + w.x) / 2, (v.y + w.y) / 2, (v.z + w.z) / 2, diam, delta.length(), diam);
  o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  return o;
}
export function tube(g: T.Object3D, m: Mat, pts: number[][], r: number) {
  return mesh(
    g,
    new T.TubeGeometry(
      new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p))),
      Math.max(8, pts.length * 4),
      r,
      7,
      false,
    ),
    m,
    0,
    0,
    0,
  );
}
export function group(g: T.Object3D, name: string, x = 0, y = 0, z = 0) {
  const o = new T.Group();
  o.name = name;
  o.position.set(x, y, z);
  g.add(o);
  return o;
}
export function hardware(g: T.Object3D, x: number, y: number, z: number, dx: number, dz: number) {
  for (const xx of [-dx, dx])
    for (const zz of [-dz, dz]) cyl(g, steel, x + xx, y, z + zz, 0.055, 0.025, 'y', true);
}
export function ringBolts(
  g: T.Object3D,
  x: number,
  y: number,
  z: number,
  r: number,
  axis: 'x' | 'z' = 'z',
) {
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const dx = r * Math.cos(a),
      dy = r * Math.sin(a);
    cyl(
      g,
      steel,
      x + (axis === 'z' ? dx : 0),
      y + dy,
      z + (axis === 'x' ? dx : 0),
      0.037,
      0.024,
      axis,
      true,
    );
  }
}
export function feet(g: T.Object3D, w: number, d: number, h = 0.15) {
  for (const x of [-w / 2, w / 2])
    for (const z of [-d / 2, d / 2]) {
      cyl(g, rubber, x, 0.032, z, 0.16, 0.064);
      cyl(g, steel, x, h / 2 + 0.035, z, 0.07, h);
    }
}
const labels = new Map<string, T.MeshBasicMaterial>();
export function plate(
  g: T.Object3D,
  txt: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  bg = '#263941',
  fg = '#e4ece7',
) {
  const key = txt + '|' + bg + '|' + fg;
  let m = labels.get(key);
  if (!m) {
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 96;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 384, 96);
    ctx.fillStyle = fg;
    ctx.fillRect(12, 14, 5, 66);
    ctx.font = 'bold 50px Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 31, 50, 341);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    m = new T.MeshBasicMaterial({ map: t });
    labels.set(key, m);
  }
  return mesh(g, new T.PlaneGeometry(w, h), m, x, y, z);
}
export function panel(g: T.Object3D, x: number, y: number, z: number, w = 0.42) {
  box(g, ink, x, y, z, w, w * 1.35, 0.13, true);
  plate(g, 'NC  840', x, y + w * 0.23, z + 0.071, w * 0.81, w * 0.44, '#264c57', '#96dcdc');
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++)
      box(
        g,
        i === 3 ? amber : steel,
        x + (i - 1.5) * w * 0.15,
        y + (j - 2.6) * w * 0.14,
        z + 0.075,
        w * 0.1,
        w * 0.08,
        0.02,
      );
  cyl(g, paint('#c74637'), x + w * 0.3, y - w * 0.5, z + 0.085, w * 0.17, 0.06, 'z');
}
export function stackLight(g: T.Object3D, x: number, y: number, z: number) {
  cyl(g, silver, x, y + 0.1, z, 0.048, 0.2);
  for (const [i, c] of ['#39be8e', '#e5ac48', '#c7594b'].entries())
    cyl(g, paint(c, 0.12, 0.28), x, y + 0.23 + i * 0.087, z, 0.11, 0.075);
  cyl(g, ink, x, y + 0.44, z, 0.12, 0.035);
}
export function batch(root: T.Object3D) {
  // Bring fixed subassemblies into a common local frame before instancing them.
  for (const child of [...root.children]) {
    if (!(child instanceof T.Group) || child.name) continue;
    child.updateMatrix();
    for (const part of [...child.children]) {
      part.updateMatrix();
      part.applyMatrix4(child.matrix);
      root.add(part);
    }
    root.remove(child);
  }
  for (const child of [...root.children]) if (child instanceof T.Group) batch(child);
  const sets = new Map<string, T.Mesh[]>();
  for (const c of root.children) {
    if (!(c instanceof T.Mesh) || c instanceof T.InstancedMesh || c.name || Array.isArray(c.material))
      continue;
    const k = c.geometry.uuid + c.material.uuid;
    const arr = sets.get(k) ?? [];
    arr.push(c);
    sets.set(k, arr);
  }
  for (const parts of sets.values()) {
    if (parts.length < 2) continue;
    const first = parts[0],
      m = new T.InstancedMesh(first.geometry, first.material, parts.length);
    parts.forEach((p, i) => {
      p.updateMatrix();
      m.setMatrixAt(i, p.matrix);
      root.remove(p);
    });
    m.castShadow = first.castShadow;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    root.add(m);
  }
}
export function bin(
  g: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  m: Mat = wood,
) {
  box(g, m, x, y + h * 0.44, z, w * 0.95, h * 0.88, d * 0.95, true);
  box(g, m, x, y + h * 0.93, z, w, h * 0.13, d, true);
  for (const e of [-1, 1]) {
    box(g, ink, x, y + h * 0.72, z + e * d * 0.48, w * 0.25, h * 0.105, 0.018);
    for (const s of [-1, 1])
      box(g, m, x + s * w * 0.35, y + h * 0.44, z + e * d * 0.47, 0.03, h * 0.7, 0.025);
  }
}
