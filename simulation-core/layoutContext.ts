import { distance, support } from './geometry';
import { edgeKey, type Layout } from './layout';
import { productive, transportLinks, type Kind, type Project } from './project';
import { length } from './route';

export const contextSchema = 'directed-line-v1';
const kinds = [
  'source',
  'conveyor',
  'cnc',
  'robot',
  'agv',
  'inspection',
  'warehouse',
  'sink',
  'assembly',
  'injection',
  'stacker',
] satisfies Kind[];
const perKind = ['count', 'cycle_s', 'capacity', 'kw'];
const geometry = [
  'forks',
  'merges',
  'feasible_links',
  'blocked_links',
  'obstructed_stations',
  'reachable_fraction',
  'sink_distance',
  'span_x_m',
  'span_z_m',
  'mean_support_y_m',
  'max_dock_gap_m',
  'max_dock_height_difference_m',
  'belt_length_m',
  'arm_plans',
  'arm_mean_seconds',
  'arm_mean_carry_m',
  'cart_route_m',
  'cart_start_x',
  'cart_start_z',
  'cart_end_x',
  'cart_end_z',
];
export const contextFields = [
  ...kinds.flatMap((kind) => perKind.map((f) => kind + ':' + f)),
  ...kinds.flatMap((a) => kinds.map((b) => a + '>' + b)),
  ...geometry,
];
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => sum(v) / Math.max(1, v.length);

// Input depends only on authored geometry, directed connections and feasible handoffs, before any simulation.
export function layoutContext(p: Project, layout: Layout): number[] {
  const nodes = p.devices.filter(productive),
    byId = new Map(nodes.map((d) => [d.id, d]));
  const groups = kinds.map((k) => nodes.filter((d) => d.kind === k));
  const adjacency = Array<number>(kinds.length * kinds.length).fill(0);
  const kin = new Map<string, number>(kinds.map((k, i) => [k, i]));
  const incoming = new Map<string, number>(),
    outgoing = new Map<string, number>();
  const valid = new Set(Object.keys(layout.edges));
  const plans = Object.values(layout.plans);
  for (const [key, plan] of Object.entries(layout.plans)) {
    const [arm] = JSON.parse(key) as [string, string, string];
    valid.add(edgeKey(plan.from, arm));
    valid.add(edgeKey(arm, plan.to));
  }
  const paths = new Map<string, string[]>();
  let directGap = 0,
    heightGap = 0,
    requested = 0;
  for (const [a, b] of transportLinks(p)) {
    const from = byId.get(a),
      to = byId.get(b);
    if (!from || !to) continue;
    requested++;
    adjacency[kin.get(from.kind)! * kinds.length + kin.get(to.kind)!]++;
    outgoing.set(a, (outgoing.get(a) ?? 0) + 1);
    incoming.set(b, (incoming.get(b) ?? 0) + 1);
    if (valid.has(edgeKey(a, b))) {
      const links = paths.get(a) ?? [];
      links.push(b);
      paths.set(a, links);
    }
    if (![from.kind, to.kind].some((k) => k === 'robot' || k === 'agv')) {
      const left = support(from, 1),
        right = support(to, 0);
      directGap = Math.max(directGap, Math.hypot(left[0] - right[0], left[2] - right[2]));
      heightGap = Math.max(heightGap, Math.abs(left[1] - right[1]));
    }
  }
  const blocked = new Set(layout.obstructed),
    queue = nodes.filter((d) => d.kind === 'source' && !blocked.has(d.id)).map((d) => d.id);
  const depths = new Map(queue.map((id) => [id, 0]));
  for (let i = 0; i < queue.length; i++) {
    for (const next of paths.get(queue[i]) ?? [])
      if (!depths.has(next)) {
        depths.set(next, depths.get(queue[i])! + 1);
        queue.push(next);
      }
  }
  const belts = nodes.filter((d) => d.kind === 'conveyor'),
    carts = Object.values(layout.routes).filter((r) => r.length);
  const extent = (v: number[]) => (v.length ? Math.max(...v) - Math.min(...v) : 0);
  const result = [
    ...groups.flatMap((ds) => [
      ds.length,
      mean(ds.map((d) => d.cycle)),
      sum(ds.map((d) => d.capacity)),
      sum(ds.map((d) => d.kw)),
    ]),
    ...adjacency,
    [...outgoing.values()].filter((n) => n > 1).length,
    [...incoming.values()].filter((n) => n > 1).length,
    valid.size,
    requested - valid.size,
    nodes.filter((d) => blocked.has(d.id)).length,
    depths.size / Math.max(1, nodes.length),
    mean(nodes.filter((d) => d.kind === 'sink' && depths.has(d.id)).map((d) => depths.get(d.id)!)),
    extent(nodes.map((d) => d.x)),
    extent(nodes.map((d) => d.z)),
    mean(nodes.filter((d) => d.kind !== 'robot').map((d) => support(d, 0.5)[1])),
    directGap,
    heightGap,
    sum(
      belts.map((d) => distance(support(d, 0), support(d, 0.5)) + distance(support(d, 0.5), support(d, 1))),
    ),
    plans.length,
    mean(plans.map((p) => p.duration)),
    mean(plans.map((p) => distance(p.pick, p.place))),
    sum(carts.map(length)),
    mean(carts.map((r) => r[0][0])),
    mean(carts.map((r) => r[0][1])),
    mean(carts.map((r) => r.at(-1)![0])),
    mean(carts.map((r) => r.at(-1)![1])),
  ];
  return result.map((n) => Math.round(n * 1e5) / 1e5);
}
