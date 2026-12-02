import { support, type XYZ } from './geometry';
import { demo, device, rng, specs, type Device, type Kind, type Project } from './project';

export const families = {
  train: [
    'belt',
    'cnc',
    'two-cnc',
    'assembly',
    'arm-cnc',
    'cart-qc',
    'parallel-cnc',
    'arm-relay',
    'merge-cnc',
    'demo',
  ],
  validation: ['cnc-assembly', 'arm-inspection'],
  test: ['parallel-inspected', 'relay-machining', 'cart-assembly'],
} as const;
export type Family = (typeof families)[keyof typeof families][number];
export const auditFamilies = ['merge-inspection', 'relay-assembly', 'cart-cnc'] as const;
export type AuditFamily = (typeof auditFamilies)[number];
export type Split = keyof typeof families;

// Interleave splits so small server jobs also contain complete, disjoint families.
export function familyFor(id: number): { split: Split; family: Family } {
  const pos = id % 10;
  const split = pos === 3 || pos === 8 ? 'validation' : pos === 4 || pos === 9 ? 'test' : 'train';
  const index =
    Math.floor(id / 10) * (split === 'train' ? 6 : 2) +
    (split === 'train' ? (pos < 3 ? pos : pos - 2) : Number(pos >= 8));
  const names = families[split];
  return { split, family: names[index % names.length] };
}

export function familyProject(family: Family | AuditFamily, seed: number, fault = false): Project {
  let state = seed >>> 0;
  const u = () => (state = rng(state)) / 4294967296;
  const p: Project = { version: 1, seed, name: family, order: 1000, devices: [], links: [] };
  const add = (kind: Kind, yaw = 0) => {
    const index = 1 + p.devices.filter((d) => d.kind === kind).length;
    const d = device(kind, specs[kind][1] + '-' + String(index).padStart(2, '0'));
    d.yaw = yaw;
    if (kind === 'conveyor') d.width = 2.4 + 1.6 * u();
    if (kind === 'assembly') d.height *= 0.875 / 1.02;
    if (kind === 'agv')
      d.route = [
        [0, 0],
        [0, 2 + 4 * u()],
      ];
    p.devices.push(d);
    return d;
  };
  const align = (d: Device, t: number, at: XYZ) => {
    const point = support(d, t);
    d.x += at[0] - point[0];
    d.z += at[2] - point[2];
    return d;
  };
  const outlet = (d: Device) => {
    if (d.kind !== 'agv') return support(d, 1);
    const [x, z] = d.route.at(-1)!;
    const angle = (d.yaw * Math.PI) / 180;
    return support(d, 1, [
      d.x + x * Math.cos(angle) + z * Math.sin(angle),
      d.z - x * Math.sin(angle) + z * Math.cos(angle),
    ]);
  };
  const link = (a: Device, b: Device) => {
    p.links.push([a.id, b.id]);
    return b;
  };
  const append = (previous: Device, kind: Kind, yaw = previous.yaw) => {
    if (previous.kind === 'cnc' && kind !== 'conveyor')
      previous = link(previous, align(add('conveyor', yaw), 0, outlet(previous)));
    return link(previous, align(add(kind, yaw), 0, outlet(previous)));
  };
  const sourceAt = (x: number, z: number, yaw = 0) => align(add('source', yaw), 1, [x, 0.935, z]);
  // Moving right (+1) or left (-1), use a mirrored pair of calibrated pick/place locations.
  const armAt = (pick: XYZ, sign: number) => {
    const d = add('robot', sign * 90);
    d.scale = 1.45;
    d.x = pick[0] + sign * 1.1;
    d.z = pick[2] + sign * 0.87;
    return d;
  };
  const armTo = (prev: Device, kind: Kind, sign = 1) => {
    const at = outlet(prev);
    const arm = link(prev, armAt(at, sign));
    return link(arm, align(add(kind, sign === 1 ? 0 : 180), 0, [at[0] + sign * 2.2, at[1], at[2]]));
  };
  if (family === 'demo') Object.assign(p, demo(), { seed, order: 1000, name: family });
  else if (family === 'parallel-cnc' || family === 'parallel-inspected') {
    const belt = align(add('conveyor', -90), 1, [0, 0.935, 0]);
    link(align(add('source', -90), 1, support(belt, 0)), belt);
    for (const sign of [1, -1]) {
      const machine = armTo(belt, 'cnc', sign);
      machine.cycle = 34;
      const last = family === 'parallel-inspected' ? append(machine, 'inspection') : machine;
      append(last, 'sink');
    }
  } else if (family === 'merge-cnc' || family === 'merge-inspection') {
    const belt = align(add('conveyor', -90), 0, [0, 0.935, 0]);
    for (const sign of [1, -1]) {
      const x = -sign * 2.2;
      const machine = align(add('cnc', sign === 1 ? 0 : 180), 1, [x, 0.935, 0]);
      const feed = align(add('conveyor', machine.yaw), 1, support(machine, 0));
      link(align(add('source', machine.yaw), 1, support(feed, 0)), feed);
      link(feed, machine);
      link(link(machine, armAt([x, 0.935, 0], sign)), belt);
    }
    append(family === 'merge-inspection' ? append(belt, 'inspection') : belt, 'sink');
  } else {
    let d = append(sourceAt(-4, 0), 'conveyor');
    switch (family) {
      case 'cnc':
        d = append(d, 'cnc');
        break;
      case 'two-cnc':
        d = append(append(append(d, 'cnc'), 'conveyor'), 'cnc');
        break;
      case 'assembly':
        d = append(d, 'assembly');
        break;
      case 'cnc-assembly':
        d = append(append(append(d, 'cnc'), 'conveyor'), 'assembly');
        break;
      case 'arm-cnc':
        d = armTo(d, 'cnc');
        break;
      case 'arm-inspection':
        d = append(armTo(d, 'cnc'), 'inspection');
        break;
      case 'arm-relay':
      case 'relay-machining':
        d = armTo(armTo(d, 'conveyor'), family === 'arm-relay' ? 'conveyor' : 'cnc');
        if (family === 'relay-machining') d = append(d, 'inspection');
        break;
      case 'cart-qc':
        d = append(append(d, 'agv'), 'inspection');
        break;
      case 'cart-assembly':
        d = append(append(append(d, 'inspection'), 'agv'), 'assembly');
        break;
      case 'relay-assembly':
        d = append(armTo(armTo(d, 'conveyor'), 'conveyor'), 'assembly');
        break;
      case 'cart-cnc':
        d = append(append(append(d, 'agv'), 'conveyor'), 'cnc');
        break;
    }
    append(d, 'sink');
  }
  const yaw = (u() - 0.5) * 60,
    angle = (yaw * Math.PI) / 180,
    co = Math.cos(angle),
    si = Math.sin(angle);
  const dx = (u() - 0.5) * 7,
    dz = (u() - 0.5) * 7,
    scale = 0.94 + 0.12 * u();
  if (fault) p.devices.find((d) => d.kind === 'sink')!.x += 2.8 + 1.8 * u();
  for (const d of p.devices) {
    const { x, z } = d;
    d.x = dx + scale * (x * co + z * si);
    d.z = dz + scale * (-x * si + z * co);
    d.yaw += yaw;
    d.scale *= scale;
    d.route = d.route.map(([a, b]) => [a * scale, b * scale]);
    d.cycle = Math.max(1, Math.round(d.cycle * (0.65 + 0.85 * u())));
    d.capacity += Math.floor(u() * 3);
    d.failure *= 0.3 + 1.8 * u();
    if (d.kind === 'inspection') d.quality -= u() * 0.06;
  }
  return p;
}
