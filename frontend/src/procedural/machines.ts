import { rollerDeck } from './logistics';
import { cncGuard } from './cncGuard';
import { spacerGeometry, spacerSteel } from './blank';
import { assemblyDeck, assemblyLane, cncLane, scales } from '../../../simulation-core/geometry';
import * as T from 'three';
import {
  box,
  cyl,
  group,
  bar,
  feet,
  plate,
  panel,
  stackLight,
  bin,
  glass,
  steel,
  ink,
  silver,
  ivory,
  teal,
  hardware,
  mesh,
  type Mat,
} from './primitives';
import type { Device } from '../../../simulation-core/project';
export function cnc(g: T.Group, m: Mat, d: Device) {
  feet(g, 2.75, 1.83);
  rollerDeck(g, 1.4, 1.68, 0.875, 0.48, 0.085);
  for (const x of [-0.52, 0.52])
    for (const [start, end] of [
      [0.19, 0.913],
      [1.1, 1.69],
    ])
      box(g, steel, x, 0.66, (start + end) / 2, 0.08, 0.095, end - start);
  box(g, ink, 0, 0.25, 0, 3.12, 0.36, 2.16, true);
  box(g, silver, 0, 0.46, 0, 3.1, 0.08, 2.12);
  box(g, m, -1.21, 1.37, -0.09, 0.7, 1.82, 2.0, true);
  box(g, m, 1.2, 1.37, -0.09, 0.73, 1.82, 2.0, true);
  box(g, m, 0, 1.38, -0.96, 2.15, 1.84, 0.25, true);
  box(g, m, 0, 2.23, -0.12, 2.99, 0.19, 1.95, true);
  box(g, ink, 0, 2.43, -0.4, 1.12, 0.35, 0.96, true);
  for (let i = 0; i < 8; i++) box(g, silver, -0.45 + i * 0.125, 2.61, -0.4, 0.035, 0.015, 0.58);
  box(g, ink, 0, 0.66, -0.1, 1.8, 0.29, 1.56, true);
  const table = group(g, 'table', 0, 0.66, cncLane);
  box(table, silver, 0, 0.01, 0, 1.12, 0.11, 0.72);
  for (let i = -2; i <= 2; i++) box(table, ink, 0, 0.072, i * 0.13, 1.08, 0.009, 0.018);
  for (const x of [-0.28, 0.28]) box(table, steel, x, 0.14, 0, 0.16, 0.15, 0.49, true);
  cyl(table, steel, 0, 0.15, 0, 0.34, 0.13);
  const grinding = d.spacerOperation === 'datum' || d.spacerOperation === 'grind';
  const spindle = group(g, 'spindle', 0, 1.87, d.finishBore || d.frontFace || grinding ? 0.02 : -0.08);
  box(spindle, ivory, 0, 0.04, 0, 0.57, 0.48, 0.54, true);
  cyl(spindle, steel, 0, -0.23, 0, 0.26, 0.23);
  const rotor = group(spindle, 'spindleRotor');
  cyl(rotor, ink, 0, -0.37, 0, 0.15, 0.12);
  if (grinding) {
    const wheel = group(rotor, 'grindingWheel', 0, -0.55, 0);
    const [sx, sy, sz] = scales(d);
    wheel.scale.set(1 / sx, 1 / sy, 1 / sz);
    cyl(wheel, steel, 0, 0.088, 0, 0.087, 0.1);
    const profile = [
      [0.033, 0.0],
      [0.053, 0.0],
      [0.053, 0.036],
      [0.033, 0.036],
      [0.033, 0.0],
    ].map(([r, y]) => new T.Vector2(r, y));
    mesh(wheel, new T.LatheGeometry(profile, 56), ivory, 0, 0, 0);
    cyl(wheel, steel, 0, 0.043, 0, 0.105, 0.015);
  } else if (d.finishBore || d.frontFace) {
    const [sx, sy, sz] = scales(d);
    const cutter = group(rotor, 'ringCutter', 0, -0.55, 0);
    cutter.scale.set(1 / sx, 1 / sy, 1 / sz);
    cyl(cutter, silver, 0, 0.072, 0, 0.056, 0.144);
    if (d.finishBore) mesh(cutter, new T.CylinderGeometry(0.051, 0.019, 0.032, 32), steel, 0, 0.016, 0);
    else cyl(cutter, steel, 0, 0.015, 0, 0.146, 0.03);
  } else cyl(rotor, silver, 0, -0.48, 0, 0.065, 0.14);
  cncGuard(g, m);
  panel(g, 1.18, 1.4, 1.13, 0.55);
  plate(g, d.id, -1.17, 1.89, 1.102, 0.58, 0.13);
  if (d.finishBore || grinding) plate(g, d.name, 0, 2.23, 0.861, 1.18, 0.132);
  for (let i = 0; i < 9; i++) box(g, ink, -1.2, 0.76 + i * 0.055, 1.099, 0.43, 0.02, 0.018);
  // Hinged service hatch and stamped ventilation slots on the exposed side.
  box(g, silver, 1.556, 1.34, -0.1, 0.018, 1.37, 1.69, true);
  box(g, m, 1.572, 1.34, -0.1, 0.024, 1.3, 1.62, true);
  for (let i = 0; i < 10; i++) box(g, ink, 1.588, 0.88 + i * 0.057, -0.29, 0.012, 0.019, 0.68);
  for (const z of [-0.79, 0.56])
    for (const y of [0.77, 1.91]) cyl(g, steel, 1.596, y, z, 0.042, 0.023, 'x', true);
  box(g, ink, 1.606, 1.55, 0.44, 0.06, 0.23, 0.042, true);
  plate(g, 'CAUTION', -0.99, 1.48, 1.107, 0.28, 0.08, '#d8aa52', '#22282a');
  plate(g, '3 AXIS  /  VMC', -1.17, 1.72, 1.104, 0.52, 0.071, '#324047', '#c5d2cf');
  for (const x of [-1.47, 1.47])
    for (const y of [0.56, 2.1]) cyl(g, steel, x, y, 1.1, 0.036, 0.015, 'z', true);
  stackLight(g, 1.25, 2.29, -0.62);
  hardware(g, 0, 0.51, 0, 1.45, 0.97);
}
export function inspection(g: T.Group, m: Mat, d: Device) {
  feet(g, 1.38, 1.06);
  box(g, ink, 0, 0.46, 0, 1.55, 0.7, 1.22, true);
  box(g, m, 0, 0.54, 0.6, 1.43, 0.59, 0.055, true);
  box(g, steel, 0, 0.78, 0, 1.65, 0.09, 1.35);
  rollerDeck(g, 1.65, 0, 0.875, 0.48);
  for (const x of [-0.61, 0.61])
    for (const z of [-0.46, 0.46]) box(g, silver, x, 1.35, z, 0.068, 0.94, 0.068);
  box(g, m, 0, 1.85, 0, 1.58, 0.15, 1.22, true);
  box(g, glass, 0, 1.36, -0.47, 1.23, 0.87, 0.024);
  if (d.spacerOperation === 'gauge') {
    box(g, ink, -0.039, 1.44, 0, 0.09, 0.65, 0.085);
    const probe = group(g, 'thicknessProbe', -0.039, 1.15, 0);
    cyl(probe, silver, 0, 0.12, 0, 0.012, 0.24);
    const pickup = group(g, 'rejectPickup', 0, 1.24, 0);
    pickup.rotation.y = Math.PI / 2;
    cyl(pickup, steel, 0, 0.14, 0, 0.023, 0.2);
    box(pickup, silver, 0, 0.045, 0, 0.095, 0.026, 0.019);
    for (const x of [-0.039, 0.039]) cyl(pickup, ink, x, 0.017, 0, 0.014, 0.034);
    box(g, steel, 0.15, 1.57, 0.23, 0.055, 0.06, 0.62);
    box(g, steel, 0, 0.864, 0.47, 0.23, 0.012, 0.22);
    for (const side of [-1, 1]) {
      box(g, m, side * 0.112, 0.914, 0.47, 0.008, 0.1, 0.22);
      box(g, m, 0, 0.914, 0.47 + side * 0.106, 0.22, 0.1, 0.008);
    }
    const rings = group(g, 'isolatedRings', 0, 0.873, 0.47);
    mesh(rings, spacerGeometry(), spacerSteel, 0, 0, 0);
    plate(g, 'NG', 0, 0.93, 0.588, 0.11, 0.052);
  } else {
    box(g, ink, 0, 1.62, 0, 0.31, 0.26, 0.27, true);
    cyl(g, teal, 0, 1.45, 0, 0.22, 0.15);
  }
  cyl(g, steel, 0, 0.83, 0, 0.65, 0.035);
  cyl(g, d.spacerOperation === 'gauge' ? silver : teal, 0, 0.85, 0, 0.44, 0.03);
  panel(g, 0.59, 1.15, 0.7, 0.3);
  plate(g, d.id, -0.28, 0.6, 0.639, 0.62, 0.14);
  stackLight(g, -0.64, 1.89, -0.39);
}
export function assembly(g: T.Group, m: Mat, d: Device) {
  feet(g, 1.5, 1.02);
  for (const x of [-0.73, 0.73]) for (const z of [-0.49, 0.49]) box(g, silver, x, 0.5, z, 0.075, 0.87, 0.075);
  box(g, m, 0, 0.95, 0, 1.8, 0.13, 1.3, true);
  box(g, silver, 0, assemblyDeck - 0.012, assemblyLane, 1.8, 0.024, 0.39);
  for (const x of [-0.5, 0.5]) box(g, steel, x, 1.4, -0.39, 0.1, 0.85, 0.1);
  box(g, ink, 0, 1.765, -0.06, 1.1, 0.13, 0.86);
  cyl(g, steel, 0, 1.6, assemblyLane, 0.19, 0.25);
  const ram = group(g, 'assemblyRam', 0, 1.3, assemblyLane);
  cyl(ram, silver, 0, 0.2, 0, 0.09, 0.39);
  cyl(ram, steel, 0, 0.012, 0, 0.16, 0.024);
  box(g, steel, 0.69, 1.13, -0.22, 0.065, 0.22, 0.075);
  panel(g, 0.69, 1.34, -0.22, 0.24);
  bin(g, -0.69, assemblyDeck, -0.23, 0.32, 0.2, 0.32);
  plate(g, d.id, 0, 0.92, 0.66, 0.55, 0.105);
}
export function injection(g: T.Group, m: Mat, d: Device) {
  feet(g, 3.7, 1.12);
  rollerDeck(g, 1.64, 1.02);
  box(g, ink, 0, 0.38, 0, 3.94, 0.56, 1.4, true);
  box(g, m, -1.35, 1.02, 0, 0.91, 0.98, 1.39, true);
  box(g, m, 0.27, 1.01, 0, 0.64, 0.94, 1.39, true);
  for (const y of [0.72, 1.32])
    for (const z of [-0.48, 0.48]) bar(g, steel, [-0.95, y, z], [0.13, y, z], 0.075);
  box(g, glass, -0.48, 1.17, 0.58, 0.96, 0.76, 0.04);
  cyl(g, silver, 1.18, 1.07, 0, 0.31, 1.33, 'x');
  for (let i = 0; i < 5; i++) cyl(g, ink, 0.71 + i * 0.2, 1.07, 0, 0.36, 0.045, 'x');
  const hopper = new T.Mesh(new T.ConeGeometry(0.34, 0.57, 20), silver);
  hopper.rotation.z = Math.PI;
  hopper.position.set(1.6, 1.61, 0);
  g.add(hopper);
  cyl(g, steel, 1.6, 1.92, 0, 0.67, 0.09);
  panel(g, -1.37, 1.12, 0.74, 0.38);
  stackLight(g, -1.65, 1.56, -0.39);
  plate(g, d.id, 0.3, 0.43, 0.72, 0.68, 0.13);
}
