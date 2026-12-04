import { support, type XYZ } from './geometry';
import { demo, device, rng, specs, type Device, type Kind, type Project } from './project';

export const families = {
  train: [
    'belt',
    'cnc',
    'two-cnc',
    'assembly',
    'transfer-cnc',
    'cart-qc',
    'parallel-cnc',
    'transfer-relay',
    'merge-cnc',
    'demo',
  ],
  validation: ['cnc-assembly', 'transfer-inspection'],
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
  const through = (prev: Device, kind: Kind) => {
    const t = append(prev, 'transfer');
    t.depth = 0.8;
    return append(t, kind);
  };
  if (family === 'demo') Object.assign(p, demo(), { seed, order: 1000, name: family });
  else if (family === 'parallel-cnc' || family === 'parallel-inspected') {
    const table = append(append(sourceAt(-6, 0), 'conveyor'), 'transfer');
    const [x, y, z] = outlet(table);
    for (const offset of [-2, 2]) {
      const belt = link(table, align(add('conveyor'), 0, [x, y, z + offset]));
      const machine = append(belt, 'cnc');
      machine.cycle = 34;
      append(family === 'parallel-inspected' ? append(machine, 'inspection') : machine, 'sink');
    }
  } else if (family === 'merge-cnc' || family === 'merge-inspection') {
    const table = add('transfer');
    table.sorting = false;
    const [x, y, z] = support(table, 0);
    for (const offset of [-2, 2]) {
      const last = align(add('conveyor'), 1, [x, y, z + offset]);
      const machine = align(add('cnc'), 1, support(last, 0));
      const belt = align(add('conveyor'), 1, support(machine, 0));
      const at = support(belt, 0);
      link(sourceAt(at[0], at[2]), belt);
      link(belt, machine);
      link(machine, last);
      link(last, table);
    }
    append(family === 'merge-inspection' ? append(table, 'inspection') : table, 'sink');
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
      case 'transfer-cnc':
        d = through(d, 'cnc');
        break;
      case 'transfer-inspection':
        d = append(through(d, 'cnc'), 'inspection');
        break;
      case 'transfer-relay':
      case 'relay-machining':
        d = through(through(d, 'conveyor'), family === 'transfer-relay' ? 'conveyor' : 'cnc');
        if (family === 'relay-machining') d = append(d, 'inspection');
        break;
      case 'cart-qc':
        d = append(append(d, 'agv'), 'inspection');
        break;
      case 'cart-assembly':
        d = append(append(append(d, 'inspection'), 'agv'), 'assembly');
        break;
      case 'relay-assembly':
        d = append(through(through(d, 'conveyor'), 'conveyor'), 'assembly');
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
    if (d.kind !== 'transfer') d.capacity += Math.floor(u() * 3);
    d.failure *= 0.3 + 1.8 * u();
    if (d.kind === 'inspection') d.quality -= u() * 0.06;
  }
  return p;
}
