import * as T from 'three';
import { bar, box, batch, paint, ink, silver, steel, releaseGeometry } from '../procedural/primitives';
import { envelopes } from '../../../simulation-core/geometry';
import type { Project, Point } from '../../../simulation-core/project';
export function floor(p?: Project, routes: Record<string, Point[]> = {}) {
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity;
  function include(x: number, z: number, hx: number, hz: number) {
    west = Math.min(west, x - hx);
    east = Math.max(east, x + hx);
    north = Math.min(north, z - hz);
    south = Math.max(south, z + hz);
  }
  for (const d of p?.devices ?? []) {
    include(d.x, d.z, 0, 0);
    for (const b of envelopes(d)) {
      const c = Math.abs(Math.cos(b.yaw)),
        sn = Math.abs(Math.sin(b.yaw));
      include(b.x, b.z, c * b.hx + sn * b.hz, sn * b.hx + c * b.hz);
    }
    for (const pt of routes[d.id] ?? [])
      include(pt[0], pt[1], (d.width * d.scale) / 2, (d.depth * d.scale) / 2);
  }
  const cx = Number.isFinite(west) ? (west + east) / 2 : 0,
    cz = Number.isFinite(north) ? (north + south) / 2 : 0;
  const hall = p?.product === 'ev-assembly';
  const margin = hall ? 7.2 : 2.4;
  const width = Math.max(18.8, east - west + margin),
    depth = Math.max(12.2, south - north + margin);

  const g = new T.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!,
    im = ctx.createImageData(256, 256);
  let r = 304;
  for (let i = 0; i < im.data.length; i += 4) {
    r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
    const n = (r % 17) - 8;
    im.data.set([103 + n, 115 + n, 118 + n, 255], i);
  }
  ctx.putImageData(im, 0, 0);
  ctx.strokeStyle = 'rgba(38,50,54,.34)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(222,230,222,.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(3, 3, 250, 250);
  const tex = new T.CanvasTexture(c);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(width / 1.9, depth / 1.9);
  tex.colorSpace = T.SRGBColorSpace;
  box(g, ink, cx, -0.23, cz, width, 0.44, depth);
  const slab = new T.Mesh(
    new T.PlaneGeometry(width - 0.16, depth - 0.16),
    new T.MeshStandardMaterial({ map: tex, roughness: 0.76, metalness: 0.19 }),
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(cx, -0.004, cz);
  slab.receiveShadow = true;
  g.add(slab);
  const line = paint('#dfae54', 0.1, 0.75),
    white = paint('#b2b9af', 0.08, 0.8);
  for (const sign of [-1, 1]) {
    box(g, line, cx, 0.004, cz + sign * (depth / 2 - 0.36), width - 0.68, 0.009, 0.045);
    box(g, line, cx + sign * (width / 2 - 0.36), 0.004, cz, 0.045, 0.009, depth - 0.68);
  }
  if (hall) {
    const walkway = paint('#586e72', 0.1, 0.87);
    for (const sign of [-1, 1]) {
      const z = cz + sign * (depth / 2 - 1.75);
      box(g, walkway, cx, 0.007, z, width - 4.4, 0.012, 1.65);
      for (const edge of [-0.87, 0.87]) box(g, line, cx, 0.017, z + edge, width - 4.4, 0.012, 0.065);
      for (const end of [-1, 1]) {
        const x = cx + end * (width / 2 - 2.8);
        for (let i = 0; i < 6; i++) box(g, white, x + i * 0.35 * -end, 0.024, z, 0.18, 0.015, 1.54);
      }
    }
    // The rear service spine runs outside the working envelope and carries the lighting bus.
    const z = cz - depth / 2 + 0.74,
      span = width - 2.5,
      sections = Math.max(2, Math.ceil(span / 13));
    for (let i = 0; i <= sections; i++) {
      const x = cx - span / 2 + (span * i) / sections;
      box(g, silver, x, 2.42, z, 0.3, 4.84, 0.33);
      box(g, line, x, 0.52, z, 0.37, 0.73, 0.41);
      box(g, ink, x, 0.11, z, 0.68, 0.22, 0.62);
      if (i === sections) continue;
      const bay = span / sections;
      for (let j = 0; j < 4; j++) {
        const a = x + (bay * j) / 4,
          b = a + bay / 4;
        bar(g, silver, [a, j % 2 ? 4.8 : 4.16, z], [b, j % 2 ? 4.16 : 4.8, z], 0.084);
      }
      box(g, white, x + bay / 2, 4.05, z, bay * 0.55, 0.055, 0.28);
    }
    for (const y of [4.16, 4.8]) box(g, steel, cx, y, z, span, 0.14, 0.18);
  }
  for (const d of p?.devices.filter((d) => d.kind === 'agv') ?? []) {
    const path = routes[d.id] ?? [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i],
        dx = b[0] - a[0],
        dz = b[1] - a[1],
        len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      const px = (a[0] + b[0]) / 2,
        pz = (a[1] + b[1]) / 2,
        angle = -Math.atan2(dz, dx),
        yaw = (d.yaw * Math.PI) / 180;
      const half =
        ((Math.abs(Math.sin(angle - yaw)) * d.width + Math.abs(Math.cos(angle - yaw)) * d.depth) * d.scale) /
          2 +
        0.08;
      for (const sign of [-1, 1])
        box(
          g,
          line,
          px - (sign * dz * half) / len,
          0.009,
          pz + (sign * dx * half) / len,
          len,
          0.008,
          0.035,
        ).rotation.y = angle;
      const count = Math.min(64, Math.max(1, Math.round(len / 0.78)));
      for (let j = 0; j < count; j++) {
        const f = (j + 0.5) / count;
        box(
          g,
          white,
          a[0] + f * dx,
          0.011,
          a[1] + f * dz,
          Math.min(0.35, (len / count) * 0.5),
          0.008,
          0.035,
        ).rotation.y = angle;
      }
    }
  }
  g.userData.bounds = { cx, cz, width, depth };
  g.userData.disposeFloor = () => {
    tex.dispose();
    slab.material.dispose();
    releaseGeometry(g);
  };
  batch(g);
  return g;
}
let contactTex: T.CanvasTexture | undefined;
export function contact() {
  if (!contactTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const ctx = c.getContext('2d')!,
      grad = ctx.createRadialGradient(48, 48, 5, 48, 48, 48);
    grad.addColorStop(0, 'rgba(255,255,255,.86)');
    grad.addColorStop(0.6, 'rgba(255,255,255,.44)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 96, 96);
    contactTex = new T.CanvasTexture(c);
  }
  return contactTex;
}
export function lighting(renderer: T.WebGLRenderer) {
  const room = new T.Scene();
  room.background = new T.Color('#89969b');
  const panel = (x: number, y: number, z: number, w: number, h: number, d: number, intensity: number) => {
    const m = new T.Mesh(
      new T.BoxGeometry(w, h, d),
      new T.MeshBasicMaterial({ color: new T.Color(intensity, intensity * 0.97, intensity * 0.9) }),
    );
    m.position.set(x, y, z);
    room.add(m);
  };
  panel(-5, 5, 0, 1, 5, 9, 4);
  panel(3, 7, -2, 8, 0.2, 2, 7);
  panel(6, 3, 4, 1, 4, 4, 2);
  const gen = new T.PMREMGenerator(renderer),
    rt = gen.fromScene(room, 0.05);
  gen.dispose();
  room.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
  return rt;
}
