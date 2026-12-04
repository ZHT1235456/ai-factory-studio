import * as T from 'three';
import {
  box,
  cyl,
  group,
  bar,
  feet,
  plate,
  bin,
  rubber,
  steel,
  ink,
  silver,
  wood,
  amber,
  orange,
  teal,
  paint,
  type Mat,
} from './primitives';
import type { Device } from '../../../simulation-core/project';
import { mecanumWheels } from './mecanum';
import { sourceFeeder } from './source';
export function rollerDeck(g: T.Group, width: number, z: number, y = 0.875, depth = 0.48, pitch = 0.15, base = 0) {
  for (const sign of [-1, 1]) {
    box(g, steel, 0, y - 0.1, z + sign * depth * 0.46, width, 0.13, 0.045);
    for (const x of [-width * 0.38, width * 0.38])
      box(g, silver, x, (base + y - 0.12) / 2, z + sign * depth * 0.36, 0.06, y - 0.12 - base, 0.06);
  }
  const n = Math.max(5, Math.ceil(width / pitch));
  for (let i = 0; i < n; i++)
    cyl(g, silver, ((i + 0.5) / n - 0.5) * width, y - 0.04, z, 0.08, depth * 0.87, 'z');
}
export function conveyor(g: T.Group, m: Mat, d: Device) {
  const w = 4,
    zWidth = 0.86;
  const bent = d.section === '转弯',
    incline = d.section === '倾斜';
  const pt = (t: number): [number, number, number] =>
    bent
      ? [-1.8 + 2.0 * Math.sin(t * Math.PI * 0.5), 0.81, -1.0 + 2.0 * (1 - Math.cos(t * Math.PI * 0.5))]
      : [(t - 0.5) * w, 0.81 + (incline ? t * 0.65 : 0), 0];
  const pts = Array.from({ length: 23 }, (_, i) => pt(i / 22));
  for (let i = 0; i < pts.length; i++) {
    const [x, y, z] = pts[i];
    const t = i / 22,
      rot = bent ? t * Math.PI * 0.5 : 0;
    const roller = group(g, '', x, y, z);
    roller.rotation.y = -rot;
    cyl(roller, i % 4 === 0 ? steel : silver, 0, 0, 0, 0.13, zWidth, 'z');
    for (const side of [-1, 1]) {
      box(roller, m, 0, -0.11, side * 0.43, 0.22, 0.16, 0.067);
      box(roller, steel, 0, 0.14, side * 0.46, 0.23, 0.038, 0.038);
    }
    if (i % 7 === 0) {
      for (const side of [-1, 1]) {
        box(roller, silver, 0, -y / 2, side * 0.34, 0.075, y - 0.04, 0.075);
        cyl(roller, rubber, 0, -y + 0.035, side * 0.34, 0.18, 0.065);
        box(roller, ink, 0, 0.035, side * 0.46, 0.038, 0.23, 0.038);
      }
      box(roller, silver, 0, -0.44, 0, 0.06, 0.07, 0.76);
    }
  }
  if (!bent)
    box(g, rubber, 0, 0.69 + (incline ? 0.29 : 0), 0, w - 0.1, 0.07, 0.77).rotation.z = incline ? 0.16 : 0;
  cyl(g, ink, -1.47, 0.57, 0.51, 0.23, 0.39, 'z');
  for (let i = 0; i < 5; i++) cyl(g, silver, -1.47, 0.57, 0.4 + i * 0.055, 0.245, 0.018, 'z');
  if (d.section === '分流' || d.section === '汇流') {
    const branch = group(g, 'branch', 0.6, 0.0, 0.56);
    branch.rotation.y = d.section === '分流' ? -0.65 : 0.65;
    for (let i = 0; i < 9; i++) cyl(branch, silver, (i - 4) * 0.14, 0.82, 0, 0.13, 0.61, 'z');
  }
  box(g, amber, -0.8, 0.94, 0.5, 0.12, 0.12, 0.08);
  plate(g, d.id, -0.25, 0.69, 0.483, 0.54, 0.12);
  if (d.spacerOperation === 'wash') {
    for (const z of [-0.34, 0.34]) {
      box(g, m, 0, 1.19, z, 2.35, 0.58, 0.04);
      for (const x of [-0.78, 0, 0.78]) box(g, steel, x, 1.22, z * 1.07, 0.035, 0.56, 0.035);
    }
    box(g, silver, 0, 1.51, 0, 2.38, 0.07, 0.74);
    for (const x of [-0.75, 0.7]) {
      cyl(g, steel, x, 1.39, 0, 0.05, 0.58, 'z');
      for (const z of [-0.14, 0, 0.14]) cyl(g, ink, x, 1.35, z, 0.034, 0.055);
    }
    plate(g, 'WASH  /  AIR', 0, 1.23, 0.366, 1.07, 0.14);
  }
}
export function agv(g: T.Group, m: Mat, d: Device) {
  box(g, rubber, 0, 0.209, 0, 1.47, 0.24, 0.52, true);
  box(g, m, 0, 0.411, 0, 1.49, 0.114, 0.89, true);
  box(g, ink, 0, 0.48, 0, 1.39, 0.09, 0.83, true);
  box(g, silver, 0, 0.53, 0, 1.0, 0.035, 0.6, true);
  for (const side of [-1, 1]) {
    box(g, m, 0, 0.273, side * 0.337, 0.55, 0.181, 0.2, true);
    box(g, rubber, 0, 0.166, side * 0.336, 0.52, 0.066, 0.18, true);
    box(g, m, side * 0.699, 0.278, 0, 0.083, 0.184, 0.852, true);
    box(g, rubber, side * 0.701, 0.166, 0, 0.085, 0.068, 0.85, true);
    box(g, paint('#86dbd5'), side * 0.69, 0.39, 0.442, 0.05, 0.027, 0.008);
  }
  mecanumWheels(g, d);
  for (let i = 0; i < 7; i++) box(g, ink, (i - 3) * 0.12, 0.55, 0, 0.04, 0.014, 0.46);
  cyl(g, amber, -0.55, 0.53, 0, 0.21, 0.08);
  cyl(g, ink, -0.55, 0.6, 0, 0.15, 0.08);
  rollerDeck(g, 1.5, 0, 0.875, 0.56, 0.15, 0.54);
  plate(g, d.id, 0, 0.275, 0.439, 0.38, 0.095);
}
export function rack(g: T.Group, m: Mat, d: Device, automated = false) {
  const w = automated ? 4.8 : 2.6,
    h = automated ? 3.5 : 2.8,
    dep = automated ? 1.6 : 1.3,
    n = automated ? 4 : 2;
  for (let i = 0; i <= n; i++) {
    const x = -w / 2 + 0.08 + (i * (w - 0.16)) / n;
    for (const side of [-1, 1]) {
      const z = side * (dep / 2 - 0.07);
      box(g, m, x, h / 2, z, 0.095, h, 0.09);
      box(g, steel, x, 0.035, z, 0.24, 0.07, 0.23);
      for (let k = 1; k < 11; k++) box(g, ink, x, (k * h) / 12, z + 0.05, 0.027, 0.043, 0.01);
    }
    for (let level = 0; level < 3; level++) {
      bar(
        g,
        silver,
        [x, (level * h) / 3 + 0.11, -dep * 0.43],
        [x, ((level + 1) * h) / 3 - 0.09, dep * 0.43],
        0.029,
      );
      bar(
        g,
        silver,
        [x, (level * h) / 3 + 0.11, dep * 0.43],
        [x, ((level + 1) * h) / 3 - 0.09, -dep * 0.43],
        0.029,
      );
    }
  }
  for (let j = 0; j < 3; j++) {
    const y = 0.22 + (j * h) / 3;
    for (const s of [-1, 1]) box(g, orange, 0, y, s * (dep / 2 - 0.08), w, 0.13, 0.09);
    box(g, silver, 0, y - 0.022, 0, w - 0.13, 0.048, dep - 0.12);
    for (let i = 0; i < n; i++) {
      if ((i + j) % 5 === 3) continue;
      const x = ((i + 0.5) * w) / n - w / 2;
      bin(
        g,
        x,
        y + 0.07,
        0,
        (w / n) * 0.81,
        h * 0.19,
        dep * 0.69,
        (i + j) % 3 === 0 ? paint('#7a9290') : wood,
      );
    }
  }
  for (const s of [-1, 1]) box(g, m, 0, h - 0.055, s * (dep / 2 - 0.07), w, 0.1, 0.095);
  if (automated) {
    rollerDeck(g, 4.8, 1.15, 0.875, 0.5);
    const carriage = group(g, 'stacker', 0.65, 0, dep * 0.56);
    box(carriage, ink, 0, h * 0.48, 0, 0.12, h * 0.95, 0.14);
    box(carriage, amber, 0.11, h * 0.48, 0, 0.06, h * 0.94, 0.12);
    const lift = group(carriage, 'lift', 0, 0.58, 0.04);
    box(lift, amber, 0, 0, 0, 0.61, 0.14, 0.34);
    for (const x of [-0.18, 0.18]) box(lift, steel, x, -0.04, -0.24, 0.065, 0.06, 0.68);
  }
  plate(g, d.id, -w * 0.35, h - 0.22, dep * 0.51, 0.67, 0.15);
}
export function pallet(g: T.Object3D) {
  for (let i = 0; i < 5; i++) box(g, wood, 0, 0.12, (i - 2) * 0.155, 1.2, 0.045, 0.13);
  for (const x of [-0.45, 0, 0.45]) {
    box(g, wood, x, 0.065, 0, 0.13, 0.09, 0.78);
    box(g, wood, x, 0.012, 0, 0.15, 0.024, 0.8);
  }
}
export function dock(g: T.Group, m: Mat, d: Device) {
  const inbound = d.kind === 'source';
  feet(g, 1.85, 1.3);
  box(g, ink, 0, 0.24, 0, 2.07, 0.29, 1.5, true);
  box(g, m, 0, 0.44, 0, 2.11, 0.16, 1.58, true);
  if (inbound) sourceFeeder(g, d, m);
  else {
    rollerDeck(g, 2.1, 0, 0.875, 0.57);
    for (const x of [-0.54, 0.42]) bin(g, x, 0.52, -0.54, 0.68, 0.35, 0.45, teal);
  }
  for (const x of [-0.79, 0.79]) box(g, amber, x, 0.69, 0.66, 0.055, 0.34, 0.055);
  plate(g, d.id, 0, 0.38, 0.8, 0.65, 0.13);
}
export function stacker(g: T.Group, m: Mat) {
  box(g, ink, 0, 0.21, 0, 1.55, 0.39, 0.86, true);
  for (const x of [-0.2, 0.2]) box(g, m, x, 1.68, -0.2, 0.12, 2.98, 0.16);
  box(g, steel, 0, 3.13, -0.2, 0.55, 0.11, 0.21);
  rollerDeck(g, 1.2, 0.65, 0.875, 0.46);
  const lift = group(g, 'lift', 0, 1.1, 0);
  box(lift, m, 0, 0, 0, 0.69, 0.17, 0.54);
  for (const x of [-0.24, 0.24]) box(lift, steel, x, 0.01, 0.31, 0.09, 0.075, 0.84);
}
