import * as T from 'three';
import type { Device } from '../../../simulation-core/project';
import { coveredEnd, isFeeder, isKit, wheelLiftHeight } from '../../../simulation-core/vehicle';
import type { DevicePose } from '../../../simulation-core/sceneState';
import {
  amber,
  bar,
  batch,
  box,
  cyl,
  group,
  ink,
  ivory,
  orange,
  paint,
  plate,
  rubber,
  silver,
  steel,
} from './primitives';

const deck = paint('#64777b'),
  lane = paint('#345461'),
  stripe = paint('#e9b250'),
  lamp = paint('#e1e7d4'),
  water = paint('#548591');
function rails(g: T.Group, w: number, spread: number, feed: boolean) {
  for (const s of [-1, 1]) {
    box(g, ink, 0, 0.16, s * spread, w, 0.18, 0.23);
    box(g, steel, 0, 0.276, s * spread, w, 0.036, 0.15);
  }
  for (let i = 0; i < Math.max(4, Math.floor(w / 0.8)); i++) {
    const x = w * ((i + 0.5) / Math.max(4, Math.floor(w / 0.8)) - 0.5);
    box(g, deck, x, 0.105, 0, 0.14, 0.12, spread * 2 + 0.52);
    for (const s of [-1, 1]) cyl(g, feed ? silver : rubber, x, 0.22, s * spread, 0.15, 0.28, 'z');
  }
}
function portal(g: T.Group, w: number, height: number, x: number, color = ivory) {
  for (const z of [-w / 2, w / 2]) {
    box(g, ink, x, 0.075, z, 0.48, 0.15, 0.4);
    box(g, color, x, height / 2, z, 0.235, height, 0.225);
    box(g, amber, x, 0.46, z, 0.25, 0.23, 0.244);
  }
  box(g, color, x, height, 0, 0.28, 0.28, w + 0.28);
}
function consoleAt(g: T.Group, x: number, z: number) {
  box(g, deck, x, 0.12, z, 0.6, 0.24, 0.46);
  box(g, ivory, x, 0.73, z, 0.44, 1.13, 0.3, true);
  box(g, ink, x, 1.47, z, 0.6, 0.47, 0.17, true);
  box(g, water, x, 1.48, z + 0.091, 0.46, 0.31, 0.018);
  cyl(g, orange, x + 0.21, 1.29, z + 0.1, 0.055, 0.04, 'z');
}
export function vehicleCell(d: Device) {
  const g = new T.Group(),
    w = d.width,
    l = d.depth,
    r = d.vehicleRole!;
  if (r === 'turn') {
    const rad = (l * 5) / 14;
    const at = (a: number, offset: number) => [
      -w / 2 + (rad + offset) * Math.sin(a),
      0.225,
      -(rad + offset) * Math.cos(a),
    ];
    for (let i = 0; i < 36; i++) {
      const a = (Math.PI * i) / 36,
        b = (Math.PI * (i + 1)) / 36;
      for (const off of [-0.61, 0.61]) bar(g, steel, at(a, off), at(b, off), 0.14);
      if (i % 2 === 0) {
        const p = at(a, -0.88),
          q = at(a, 0.88);
        p[1] = q[1] = 0.145;
        bar(g, deck, p, q, 0.17);
      }
      if (i % 4 === 0) {
        const p = at(a, 1.56);
        box(g, amber, p[0], 0.35, p[2], 0.1, 0.7, 0.1);
      }
    }
    consoleAt(g, -w / 2 + 0.7, 0);
    plate(g, d.id, -w / 2 + 0.7, 1.44, 0.16, 0.46, 0.15);
  } else if (isFeeder(d)) {
    const prep = r === 'kitSource';
    box(g, lane, 0, 0.065, 0, w - 0.06, 0.13, l - 0.12);
    rails(g, w, 0.71, true);
    for (const side of [-1, 1]) {
      box(g, stripe, 0, 0.139, side * (l / 2 - 0.13), w - 0.28, 0.012, 0.075);
      if (prep) {
        for (const end of [-1, 1])
          box(g, ivory, end * w * 0.34, 0.92, side * (l / 2 - 0.43), 0.12, 1.54, 0.12);
        box(g, deck, 0, 1.69, side * (l / 2 - 0.43), w * 0.7, 0.12, 0.65);
        for (const x of [-0.25, 0.2]) {
          box(g, ink, x * w, 0.48, side * (l / 2 - 0.43), w * 0.27, 0.64, 0.65, true);
          box(g, silver, x * w, 0.7, side * (l / 2 - 0.43), w * 0.27, 0.04, 0.67);
        }
      }
    }
    if (prep) portal(g, l - 0.65, 2.95, -w * 0.37, deck);
    plate(g, d.id, w * 0.29, prep ? 1.69 : 0.39, l / 2 - 0.09, 1.06, 0.29);
  } else {
    const side = l / 2;
    box(g, deck, 0, 0.064, 0, w - 0.035, 0.128, l - 0.03);
    for (const s of [-1, 1]) {
      box(g, lane, 0, 0.139, s * (side - 0.57), w - 0.05, 0.025, 1.05);
      box(g, stripe, 0, 0.158, s * (side - 1.07), w - 0.08, 0.014, 0.062);
      for (let i = 0; i < 7; i++)
        box(g, silver, -w * 0.42 + i * w * 0.14, 0.158, s * (side - 0.52), 0.019, 0.012, 0.69);
    }
    rails(g, w, 0.61, false);
    if (r === 'body' || r === 'dispatch') {
      const sign = r === 'body' ? -1 : 1,
        x = sign * (w / 2 - 0.08),
        length = 2 * coveredEnd;
      const extension = group(g, '', sign * (w / 2 + coveredEnd / 2), 0, 0);
      rails(extension, coveredEnd, 0.61, false);
      for (const shift of [-length * 0.47, 0, length * 0.47]) portal(g, 3.1, 3.0, x + shift);
      box(g, ivory, x, 3.03, 0, length, 0.21, 3.44);
      for (const z of [-1.56, 1.56]) {
        box(g, lane, x, 1.42, z, length - 0.24, r === 'dispatch' ? 2.63 : 0.76, 0.12);
        box(g, deck, x, 2.72, z, length - 0.14, 0.32, 0.14);
      }
      box(g, lane, sign * (w / 2 + coveredEnd - 0.13), 1.46, 0, 0.14, 2.84, 3.06);
      plate(g, r === 'body' ? 'BODY IN' : 'RELEASE', x, 2.73, 1.65, 1.73, 0.3);
    } else if (r === 'water') {
      for (const x of [-w * 0.35, w * 0.35]) portal(g, 3.12, 3.05, x, deck);
      box(g, ivory, 0, 3.13, 0, w * 0.78, 0.17, 3.48);
      for (const z of [-1.56, 1.56]) {
        box(g, water, 0, 1.37, z, w * 0.73, 2.13, 0.08);
        for (let i = 0; i < 5; i++) cyl(g, steel, -w * 0.29 + i * w * 0.145, 2.59, z * 0.95, 0.16, 0.15);
      }
      for (const z of [-1.22, 1.22]) box(g, ink, 0, 0.142, z, w * 0.77, 0.012, 0.25);
    } else if (r === 'alignment') {
      for (const x of [-1.38, 1.39])
        for (const z of [-0.86, 0.86]) {
          box(g, ink, x, 0.19, z, 1.14, 0.13, 0.68);
          for (const off of [-0.28, 0.28]) cyl(g, rubber, x + off, 0.438, z, 0.34, 0.55, 'z');
        }
      for (const z of [-1.49, 1.49]) {
        box(g, silver, 0.65, 0.84, z, 0.18, 1.36, 0.18);
        box(g, ink, 0.65, 1.42, z, 0.4, 0.25, 0.33);
      }
    } else if (r === 'repair') {
      for (const x of [-1.4, 1.4])
        for (const z of [-1.19, 1.19]) {
          box(g, orange, x, 0.56, z, 0.29, 0.88, 0.28);
          box(g, ink, x, 0.9, z * 0.85, 0.39, 0.16, 0.59);
        }
      box(g, lane, -1.8, 0.61, side - 0.48, 1.32, 0.88, 0.68, true);
    } else if (r === 'electrical' || r === 'audit') {
      portal(g, 3.12, 2.95, -0.75, deck);
      for (const z of [-1.46, 1.46]) box(g, lamp, -0.75, 1.53, z, 0.09, 1.62, 0.065);
      box(g, lamp, -0.72, 2.78, 0, 0.18, 0.055, 2.55);
    } else if (isKit(r)) {
      // A side dock supports the sequenced kit independently of the body skid.
      box(g, ink, 0, 0.162, -l * 0.4, 3.98, 0.02, 1.62);
      for (const x of [-2.03, 2.03]) box(g, stripe, x, 0.179, -l * 0.4, 0.047, 0.014, 1.65);
      for (const x of [-0.79, 0.79]) box(g, silver, x, 0.29, -side + 0.53, 0.13, 0.3, 1.09);
      if (r === 'battery' || r === 'marriage') {
        box(g, ink, 0, 0.156, 0, 2.44, 0.16, 1.34);
        for (const z of [-0.58, 0.58]) {
          bar(g, orange, [-0.95, 0.17, z], [0.93, 0.51, z], 0.115);
          bar(g, orange, [-0.95, 0.51, z], [0.93, 0.17, z], 0.115);
        }
        box(g, steel, 0, 0.46, 0, 2.17, 0.1, 1.27);
        for (const z of [-1.31, 1.31]) box(g, amber, 0, 0.51, z, 0.89, 0.72, 0.34, true);
      } else if (r === 'wheels') {
        const table = group(g, 'wheelLift', 0, 0, 0);
        for (const x of [-1.12, 1.12]) {
          box(table, deck, x, 0.245, 0, 0.26, 0.1, 1.36);
          for (const z of [-0.45, 0.45]) {
            box(g, ink, x, 0.11, z, 0.32, 0.2, 0.28);
            box(table, silver, x, -0.25, z, 0.14, 0.92, 0.14);
          }
        }
        for (const x of [-1.38, 1.39])
          for (const s of [-1, 1]) {
            box(g, lane, x, 0.57, s * 1.66, 0.43, 0.89, 0.49);
            cyl(g, silver, x, 0.87, s * 1.37, 0.25, 0.27, 'z');
          }
      } else {
        portal(g, 3.75, 3.2, 0, ivory);
        box(g, orange, 0, 3.04, 0, 0.47, 0.26, 1.09, true);
        const tool = group(g, 'kitLift', 0, 2.76, 0);
        for (const x of [-0.38, 0.38]) {
          cyl(tool, steel, x, 0.19, 0, 0.041, 0.52);
          box(tool, amber, x, -0.08, 0, 0.25, 0.1, 0.43);
        }
        box(tool, deck, 0, 0.025, 0, 1.18, 0.1, 0.11);
      }
    }
    consoleAt(g, -w * 0.38, side - 0.38);
    plate(g, d.id, -w * 0.38, 1.47, side - 0.28, 0.52, 0.16);
    const post = group(g, 'vehicleSignal', w * 0.39, 0, side - 0.38);
    cyl(post, ink, 0, 0.88, 0, 0.071, 1.7);
    cyl(post, amber, 0, 1.82, 0, 0.126, 0.17);
    plate(g, d.id, 0, 0.28, side - 0.015, 1.12, 0.27);
  }
  batch(g);
  g.scale.setScalar(d.scale);
  g.userData.device = d.id;
  return g;
}
export function bindVehicleCell(g: T.Object3D) {
  const lift = g.getObjectByName('kitLift'),
    table = g.getObjectByName('wheelLift');
  return (pose: DevicePose) => {
    if (lift)
      lift.position.y = 2.76 - (pose.processPayload ? 0.48 * Math.sin(Math.PI * pose.progress) ** 2 : 0);
    if (table) table.position.y = pose.processPayload ? wheelLiftHeight(pose.progress) : 0;
  };
}
