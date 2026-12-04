import {
  closedLoopDemo,
  crossLineDemo,
  demo,
  device,
  sortingDemo,
  transportLinks,
  type Device,
  type Project,
} from './project';
import { support } from './geometry';

type OldDevice = Omit<Device, 'kind'> & {
  kind: Device['kind'] | 'robot';
  robotTended?: boolean;
  backFace?: boolean;
};
const presets = new Map<number, () => Project>([
  [39493263, demo],
  [91253408, closedLoopDemo],
  [1498776431, closedLoopDemo],
  [2844809576, sortingDemo],
  [1192647138, crossLineDemo],
]);
function geometrySignature(p: Project) {
  const text = JSON.stringify([
    p.devices
      .map((d) => [d.id, d.kind, d.x, d.z, d.yaw, d.width, d.depth, d.height, d.scale, d.route ?? []])
      .sort(),
    p.links.map((pair) => pair.join('>')).sort(),
    (p.circuits ?? []).map((c) => c.stops.join('>')).sort(),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}
// Match only shipped geometry and wiring. Edited layouts retain their coordinates and connections.
export function upgradeTransferProject(p: Project): boolean {
  const devices = p.devices as OldDevice[];
  if (!devices.some((d) => d?.kind === 'robot' || d?.robotTended || d?.backFace)) return false;
  const arms = devices.filter((d) => d.kind === 'robot');
  const source = presets.get(geometrySignature(p));
  const mapping = new Map<string, string>();
  const lanes = new Map<string, string>();
  if (source) {
    const next = source();
    const byId = new Map(devices.map((d) => [d.id, d]));
    const target = next.devices.find((d) => d.id === 'TR-01')?.id ?? 'CV-LINK';
    mapping.set('RB-01', target);
    if (source === sortingDemo) {
      lanes.set('CNC-02', 'A-IN');
      lanes.set('CNC-03', 'B-IN');
    }
    for (const d of next.devices) {
      const old = byId.get(d.id);
      if (!old) continue;
      for (const key of [
        'cycle',
        'kw',
        'failure',
        'repair',
        'quality',
        'mass',
        'friction',
        'capacity',
      ] as const)
        if (old[key] !== undefined) d[key] = old[key];
      if (old.palletCount !== undefined) d.palletCount = old.palletCount;
      if (old.material) d.material = old.material;
      if (old.color) d.color = old.color;
      if (old.name && !old.robotTended) d.name = old.name;
      if (old.group && !old.robotTended) d.group = old.group;
      if (old.robotTended) d.finishBore = true;
    }
    for (const circuit of next.circuits ?? []) {
      const old = p.circuits?.find((c) => c.kind === circuit.kind && c.stops[0] === circuit.stops[0]);
      if (old?.kind === 'rework' && circuit.kind === 'rework') {
        circuit.limit = old.limit;
        circuit.recoverable = old.recoverable;
      }
    }
    p.devices = next.devices;
    p.links = next.links;
    p.circuits = next.circuits;
  } else {
    const taken = new Set(p.devices.map((d) => d.id));
    const unique = (preferred: string) => {
      let id = preferred,
        n = 1;
      while (taken.has(id)) id = preferred + '-' + n++;
      taken.add(id);
      return id;
    };
    const edges = transportLinks(p);
    for (const arm of arms) {
      const tableId = unique(arm.id.startsWith('RB-') ? 'TR-' + arm.id.slice(3) : 'TR');
      mapping.set(arm.id, tableId);
      const machines = new Set(
        devices
          .filter(
            (d) =>
              d.robotTended &&
              edges.some(([a, b]) => a === arm.id && b === d.id) &&
              edges.some(([a, b]) => a === d.id && b === arm.id),
          )
          .map((d) => d.id),
      );
      const mergeId = machines.size ? unique('MG-' + tableId) : tableId;
      const incoming = edges.filter(([, b]) => b === arm.id).map(([a]) => a);
      const outgoing = edges.filter(([a]) => a === arm.id).map(([, b]) => b);
      const make = (id: string, inputs: string[], outputs: string[], sorting: boolean) => {
        const d = device('transfer', id, arm.x, arm.z, '输送与移载');
        d.sorting = sorting;
        const neighbor = (ids: string[]) =>
          ids
            .map((i) => devices.find((x) => x.id === i))
            .filter((v): v is Device => !!v && v.kind !== 'robot');
        const src = neighbor(inputs),
          dst = neighbor(outputs);
        if (src.length && dst.length) {
          const a = support(src[0], 1),
            tangent = support(src[0], 0.98);
          const yaw = Math.atan2(tangent[2] - a[2], a[0] - tangent[0]);
          const c = Math.cos(yaw),
            s = Math.sin(yaw);
          const xy = (v: number[]) => [v[0] * c - v[2] * s, v[0] * s + v[2] * c];
          const ins = src.map((x) => xy(support(x, 1))),
            outs = dst.map((x) => xy(support(x, 0)));
          const left = ins[0][0],
            right = outs[0][0],
            zs = [...ins, ...outs].map((v) => v[1]);
          if (right - left >= 0.4 && right - left <= 50) {
            const x = (left + right) / 2,
              z = (Math.max(...zs) + Math.min(...zs)) / 2;
            d.x = x * c + z * s;
            d.z = -x * s + z * c;
            d.yaw = (yaw * 180) / Math.PI;
            d.width = right - left;
            d.depth = Math.min(50, Math.max(0.65, Math.max(...zs) - Math.min(...zs) + 0.6));
            d.height = ((a[1] - 0.06) * 0.92) / 0.875;
          }
        }
        p.devices.push(d);
      };
      make(
        tableId,
        incoming.filter((i) => !machines.has(i)),
        machines.size ? [...machines] : outgoing,
        !!arm.sorting,
      );
      if (machines.size)
        make(
          mergeId,
          [...machines],
          outgoing.filter((id) => !machines.has(id)),
          false,
        );
      for (const edge of p.links) {
        if (edge[0] === arm.id) edge[0] = machines.size && !machines.has(edge[1]) ? mergeId : tableId;
        if (edge[1] === arm.id) edge[1] = machines.has(edge[0]) ? mergeId : tableId;
      }
      for (const circuit of p.circuits ?? [])
        circuit.stops = circuit.stops.map((id, i, stops) =>
          id === arm.id ? (machines.has(stops[i - 1]) ? mergeId : tableId) : id,
        );
    }
    p.devices = p.devices.filter((d) => (d as OldDevice).kind !== 'robot');
    for (const d of p.devices as OldDevice[]) {
      if (d.robotTended) {
        d.finishBore = true;
        if (d.backFace) d.name = '内孔精镗中心';
      }
      delete d.robotTended;
      delete d.backFace;
    }
  }
  for (const o of p.orders ?? [])
    if (o.sortDestinations) {
      o.sortDestinations = Object.fromEntries(
        Object.entries(o.sortDestinations).map(([id, lane]) => [
          mapping.get(id) ?? id,
          lanes.get(lane) ?? lane,
        ]),
      );
    }
  return true;
}
