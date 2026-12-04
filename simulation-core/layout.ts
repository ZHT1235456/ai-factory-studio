import {
  conveyorDistances,
  conveyorFits,
  distance,
  envelopes,
  overlap,
  support,
  type WorkStops,
  type XYZ,
} from './geometry';
import { transferDock } from './transferTable';
import { dockDirection, isFeeder, isKit, kits, vehicleConnection, vehicleDock } from './vehicle';
import { length, planRoute } from './route';
import { feedObstruction } from './sourceFeed';
import { productive, transportLinks, type Device, type Point, type Project } from './project';

export interface LayoutIssue {
  devices: string[];
  message: string;
}
export interface Interface {
  exit: XYZ;
  entry: XYZ;
}
export interface Layout {
  routes: Record<string, Point[]>;
  edges: Record<string, Interface>;
  issues: LayoutIssue[];
  obstructed: string[];
  workStops: Record<string, WorkStops>;
  beltDistances: Record<string, number[]>;
}
export const edgeKey = (a: string, b: string) => JSON.stringify([a, b]);
export const horizontalTolerance = 0.08;
export const heightTolerance = 0.025;
function docks(d: Device, output: boolean, route?: Point[], near?: XYZ) {
  if (d.kind === 'transfer') {
    const point = transferDock(d, output, near),
      end = support(d, output ? 1 : 0),
      inner = support(d, output ? 0.98 : 0.02);
    return [{ point, inner: point.map((v, i) => v + inner[i] - end[i]) as XYZ }];
  }
  if (d.kind === 'agv') {
    const center = output ? route?.at(-1) : route?.[0];
    return [0, 1].map((f) => ({
      point: support(d, f, center),
      inner: support(d, f === 0 ? 0.1 : 0.9, center),
    }));
  }
  return [{ point: support(d, output ? 1 : 0), inner: support(d, output ? 0.98 : 0.02) }];
}
export function fitInterface(a: Device, b: Device, routes: Record<string, Point[]>): Interface | string {
  if (a.vehicleRole || b.vehicleRole) {
    if (!vehicleConnection(a, b)) return '整车工艺顺序或配套模块与接收工位不符';
    const exit = vehicleDock(a, true, b),
      entry = vehicleDock(b, false, a);
    if (
      Math.hypot(exit[0] - entry[0], exit[2] - entry[2]) > horizontalTolerance ||
      Math.abs(exit[1] - entry[1]) > heightTolerance
    )
      return '滑橇或模块侧向接口错位，请对准接收工位';
    const left = dockDirection(a, true, b),
      right = dockDirection(b, false, a);
    if (left[0] * right[0] + left[1] * right[1] > -0.98) return '滑橇接口朝向不一致';
    return { exit, entry };
  }
  const pairs = docks(a, true, routes[a.id]).flatMap((ref) =>
    docks(b, false, routes[b.id], ref.point).flatMap((to) =>
      docks(a, true, routes[a.id], to.point).map((from) => ({ from, to })),
    ),
  );
  pairs.sort((x, y) => distance(x.from.point, x.to.point) - distance(y.from.point, y.to.point));
  const { from, to } = pairs[0],
    out = from.point,
    entry = to.point;
  const gap = Math.hypot(out[0] - entry[0], out[2] - entry[2]),
    level = Math.abs(out[1] - entry[1]);
  if (gap > horizontalTolerance)
    return '端口水平间距 ' + gap.toFixed(2) + ' m，需在 ' + horizontalTolerance + ' m 内对接';
  if (level > heightTolerance)
    return '台面高差 ' + level.toFixed(3) + ' m，需在 ' + heightTolerance + ' m 内对接';
  const ax = out[0] - from.inner[0],
    az = out[2] - from.inner[2],
    bx = to.inner[0] - entry[0],
    bz = to.inner[2] - entry[2];
  if (ax * bx + az * bz < 0.86 * Math.hypot(ax, az) * Math.hypot(bx, bz))
    return '进出料方向不一致，请旋转设备对接端口';
  return { exit: out, entry };
}
export function compileLayout(p: Project): Layout {
  const layout: Layout = {
    routes: {},
    edges: {},
    issues: [],
    obstructed: [],
    workStops: {},
    beltDistances: {},
  };
  const links = transportLinks(p);
  const returns = new Set<string>();
  for (const circuit of p.circuits ?? [])
    for (let i = 1; i < circuit.stops.length; i++)
      returns.add(edgeKey(circuit.stops[i - 1], circuit.stops[i]));
  const byId = new Map(p.devices.map((d) => [d.id, d]));
  const bodies = p.devices.map((d) => ({ d, boxes: envelopes(d) }));
  const blocked = new Set<string>();
  const issue = (devices: string[], message: string) => layout.issues.push({ devices, message });
  for (let i = 0; i < bodies.length; i++) {
    const { d, boxes } = bodies[i];
    if (d.kind === 'transfer' && (d.depth * d.scale < 0.46 || d.width * d.scale < 0.42)) {
      blocked.add(d.id);
      issue([d.id], '移载台滚面无法完整承托托盘');
    }
    if (
      d.vehicleRole &&
      (d.width * d.scale < (isFeeder(d) ? 2.5 : 5.2) ||
        d.depth * d.scale < (isFeeder(d) ? 2.2 : 3.2) ||
        (d.vehicleRole === 'turn' && (d.width - (d.depth * 5) / 14) * d.scale < 2.25))
    ) {
      blocked.add(d.id);
      issue([d.id], '设备净空不足以承托整车滑橇或模块托架');
    }
    if (p.product === 'ev-assembly' && productive(d) && !d.vehicleRole) {
      blocked.add(d.id);
      issue([d.id], '请为设备配置整车工序并检查滑橇接口');
    }
    if (d.kind === 'source' && !d.vehicleRole) {
      const obstruction = feedObstruction(d);
      if (obstruction) {
        blocked.add(d.id);
        issue([d.id], obstruction);
      }
    }
    if (d.kind === 'conveyor') {
      layout.beltDistances[d.id] = conveyorDistances(d, layout.workStops[d.id]);
      if (!conveyorFits(d, false)) {
        blocked.add(d.id);
        issue([d.id], '输送面尺寸小于标准工件及侧向间隙');
      }
    }
    if (d.kind === 'agv') {
      layout.routes[d.id] = planRoute(p, d);
      if (length(layout.routes[d.id]) < 0.1) {
        blocked.add(d.id);
        issue([d.id], '搬运路线未到达卸料点，检查路点和车身净空');
      }
    }
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (!productive(d) && !productive(b.d)) continue;
      if (boxes.some((x) => b.boxes.some((y) => overlap(x, y, -0.025)))) {
        blocked.add(d.id);
        blocked.add(b.d.id);
        issue([d.id, b.d.id], '设备实体重叠，请移动或旋转设备');
      }
    }
  }
  layout.obstructed = [...blocked];
  for (const [ai, bi] of links) {
    const a = byId.get(ai)!,
      b = byId.get(bi)!;
    if (
      !productive(a) ||
      !productive(b) ||
      ((a.kind === 'sink' || b.kind === 'source') && !returns.has(edgeKey(ai, bi)))
    ) {
      issue([ai, bi], '设备不支持该方向的物料交接');
      continue;
    }
    if (blocked.has(ai) || blocked.has(bi)) continue;
    const result = fitInterface(a, b, layout.routes);
    if (typeof result === 'string') issue([ai, bi], result);
    else layout.edges[edgeKey(ai, bi)] = result;
  }
  for (const d of p.devices.filter(productive)) {
    if (
      isKit(d.vehicleRole) &&
      !links.some(
        ([from, to]) =>
          to === d.id && byId.get(from)?.vehicleKit === d.vehicleRole && layout.edges[edgeKey(from, to)],
      )
    )
      issue([d.id], '缺少可用的' + kits[d.vehicleRole][0] + '侧向供料接口');
    if (d.kind !== 'source' && !links.some((l) => l[1] === d.id)) issue([d.id], '尚未连接上游供料');
    if (d.kind !== 'sink' && !links.some((l) => l[0] === d.id)) issue([d.id], '尚未连接下游出料');
    if (d.palletCount && !p.circuits?.some((c) => c.kind === 'pallet' && c.stops.at(-1) === d.id))
      issue([d.id], '启用了周转托盘，尚未配置通回供给站的空盘回路');
  }
  const nodes = p.devices.filter(productive);
  if (p.circuits?.length) {
    // Circuit-only links may carry a defective part or an empty tray, never a fresh order.
    const reachable = new Set(nodes.filter((d) => d.kind === 'sink').map((d) => d.id));
    const incoming = new Map<string, string[]>();
    for (const [a, b] of p.links) {
      const next = incoming.get(b) ?? [];
      next.push(a);
      incoming.set(b, next);
    }
    const work = [...reachable];
    while (work.length)
      for (const id of incoming.get(work.pop()!) ?? []) {
        if (!reachable.has(id)) {
          reachable.add(id);
          work.push(id);
        }
      }
    for (const d of nodes)
      if (d.kind === 'source' && !reachable.has(d.id)) issue([d.id], '合格件的正向工艺尚未连到成品出口');
  }
  for (const direction of ['source', 'sink'] as const) {
    const paths = new Map<string, string[]>();
    for (const [a, b] of links) {
      const [from, to] = direction === 'source' ? [a, b] : [b, a];
      const next = paths.get(from) ?? [];
      next.push(to);
      paths.set(from, next);
    }
    const open = nodes.filter((d) => d.kind === direction).map((d) => d.id),
      seen = new Set(open);
    while (open.length)
      for (const id of paths.get(open.pop()!) ?? [])
        if (!seen.has(id)) {
          seen.add(id);
          open.push(id);
        }
    const missing = nodes
      .filter((d) => !seen.has(d.id) && !layout.issues.some((issue) => issue.devices.includes(d.id)))
      .map((d) => d.id);
    if (missing.length)
      issue(missing, direction === 'source' ? '工艺路径未连通原料供给站' : '工艺路径未通往成品出口');
  }
  return layout;
}
