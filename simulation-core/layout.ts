import { armPlan, parkedArm, keyOfPlan, type ArmPlan } from './armMotion';
import {
  armEnvelopes,
  backFaceCell,
  carrierRadius,
  conveyorDistances,
  conveyorFits,
  distance,
  envelopes,
  flipObstruction,
  overlap,
  support,
  type WorkStops,
  type XYZ,
} from './geometry';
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
  plans: Record<string, ArmPlan>;
  edges: Record<string, Interface>;
  issues: LayoutIssue[];
  obstructed: string[];
  workStops: Record<string, WorkStops>;
  beltDistances: Record<string, number[]>;
}
export const edgeKey = (a: string, b: string) => JSON.stringify([a, b]);
export const horizontalTolerance = 0.08;
export const heightTolerance = 0.025;
function docks(d: Device, output: boolean, route?: Point[]) {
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
  if (a.robotTended || b.robotTended) return '单工装机床须由机械臂装卸，输送设备不能直接进出夹具';
  const pairs = docks(a, true, routes[a.id]).flatMap((from) =>
    docks(b, false, routes[b.id]).map((to) => ({ from, to })),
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
    plans: {},
    edges: {},
    issues: [],
    obstructed: [],
    workStops: {},
    beltDistances: {},
  };
  const links = transportLinks(p);
  const returns = new Set<string>(),
    circuitArms = new Set<string>();
  for (const circuit of p.circuits ?? []) {
    const stops = circuit.stops;
    for (let i = 1; i < stops.length; i++) {
      returns.add(edgeKey(stops[i - 1], stops[i]));
      if (i + 1 < stops.length) circuitArms.add(keyOfPlan(stops[i], stops[i - 1], stops[i + 1]));
    }
  }
  const byId = new Map(p.devices.map((d) => [d.id, d]));
  const bodies = p.devices.map((d) => ({ d, boxes: envelopes(d) }));
  const blocked = new Set<string>();
  const issue = (devices: string[], message: string) => layout.issues.push({ devices, message });
  const tendingArms = new Map<string, Set<string>>();
  for (const machine of p.devices.filter((d) => d.robotTended)) {
    layout.workStops[machine.id] = { inlet: 0.5, outlet: 0.5 };
    const feeders = new Set(links.filter(([, b]) => b === machine.id).map(([a]) => a));
    const receivers = new Set(links.filter(([a]) => a === machine.id).map(([, b]) => b));
    let connected = false;
    for (const id of new Set([...feeders, ...receivers])) {
      if (byId.get(id)?.kind !== 'robot') continue;
      const machines = tendingArms.get(id) ?? new Set<string>();
      tendingArms.set(id, machines);
      if (feeders.has(id) && receivers.has(id)) {
        machines.add(machine.id);
        connected = true;
      } else issue([id, machine.id], '机器人与这台机床需要双向连接');
    }
    if (!connected) {
      blocked.add(machine.id);
      issue([machine.id], '单工装机床与同一台机器人之间需要双向连接');
    }
  }
  for (const [a, b] of links) {
    const pick = tendingArms.has(b) || byId.get(b)?.sorting;
    if (!pick && !tendingArms.has(a) && !byId.get(a)?.sorting) continue;
    const d = byId.get(pick ? a : b)!;
    if (d.robotTended || d.kind === 'agv' || d.kind === 'robot') continue;
    const length = Math.hypot(support(d, 1)[0] - support(d, 0)[0], support(d, 1)[2] - support(d, 0)[2]);
    const margin = carrierRadius + 0.065;
    if (length < 2 * margin) {
      blocked.add(d.id);
      issue([d.id], '机械臂交接台过短，无法完整承托工件');
    } else {
      const stops = (layout.workStops[d.id] ??= {});
      if (pick) stops.outlet = 1 - margin / length;
      else stops.inlet = margin / length;
    }
  }
  for (let i = 0; i < bodies.length; i++) {
    const { d, boxes } = bodies[i];
    if (d.backFace) {
      const obstruction = flipObstruction(d);
      if (obstruction) {
        blocked.add(d.id);
        issue([d.id], obstruction);
      }
    }
    if (d.kind === 'source') {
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
    if (a.kind === 'robot' || b.kind === 'robot') {
      if (a.kind === 'robot' && b.kind === 'robot')
        issue([ai, bi], '双臂直接递件需要同步控制，请添加固定交接台');
      continue;
    }
    const result = fitInterface(a, b, layout.routes);
    if (typeof result === 'string') issue([ai, bi], result);
    else layout.edges[edgeKey(ai, bi)] = result;
  }
  for (const arm of p.devices.filter((d) => d.kind === 'robot' && !blocked.has(d.id))) {
    const upstream = links.filter((l) => l[1] === arm.id).map((l) => byId.get(l[0])!);
    const downstream = links.filter((l) => l[0] === arm.id).map((l) => byId.get(l[1])!);
    if (!upstream.length || !downstream.length) issue([arm.id], '机械臂需要取件和放件工位');
    const nearby = bodies
      .filter((b) => b.d.id !== arm.id && b.d.kind !== 'agv')
      .flatMap(({ d }) =>
        (d.kind === 'robot' ? [...armEnvelopes(d), ...parkedArm(d)] : armEnvelopes(d)).map((box) => ({
          id: d.id,
          box,
        })),
      );
    for (const a of upstream)
      for (const b of downstream) {
        const machines = tendingArms.get(arm.id);
        if ((a.robotTended && !machines?.has(a.id)) || (b.robotTended && !machines?.has(b.id))) continue;
        if (tendingArms.has(arm.id) && !!a.robotTended === !!b.robotTended) continue;
        const circuitTrip = circuitArms.has(keyOfPlan(arm.id, a.id, b.id));
        if (
          !circuitTrip &&
          (!p.links.some(([from, to]) => from === a.id && to === arm.id) ||
            !p.links.some(([from, to]) => from === arm.id && to === b.id))
        )
          continue;
        if (
          [a, b].some((d) => blocked.has(d.id) || !productive(d) || d.kind === 'robot') ||
          (!circuitTrip && (a.kind === 'sink' || b.kind === 'source'))
        )
          continue;
        if (a.id === b.id) {
          issue([a.id, arm.id], '取放不可占用同一工位');
          continue;
        }
        const pick =
          a.kind === 'agv'
            ? support(a, 0.5, layout.routes[a.id].at(-1))
            : support(a, layout.workStops[a.id]?.outlet ?? 1);
        const place =
          b.kind === 'agv'
            ? support(b, 0.5, layout.routes[b.id][0])
            : support(b, layout.workStops[b.id]?.inlet ?? 0);
        const reach = 2.5 * Math.max(arm.width / 1.65, arm.depth / 1.65, arm.height / 2.15) * arm.scale;
        const near = nearby.filter(
          (o) => Math.hypot(o.box.x - arm.x, o.box.z - arm.z) <= reach + Math.hypot(o.box.hx, o.box.hz),
        );
        for (const [d, pos] of [
          [a, layout.routes[a.id]?.at(-1)],
          [b, layout.routes[b.id]?.[0]],
        ] as const)
          if (d.kind === 'agv' && pos)
            near.push(...armEnvelopes({ ...d, x: pos[0], z: pos[1] }).map((box) => ({ id: d.id, box })));
        const task = b.robotTended ? 'load' : a.robotTended ? 'unload' : undefined;
        const carrier = p.devices.some((d) => !!d.palletCount);
        const machine = b.backFace ? b : a.backFace ? a : undefined;
        const geometry = machine && backFaceCell(machine);
        const feeder = near.some((o) => byId.get(o.id)?.kind === 'source');
        const build = (tray: boolean, backUp: boolean, flip = !!geometry) =>
          armPlan(
            arm,
            a.id,
            b.id,
            pick,
            place,
            near,
            tray,
            task,
            feeder,
            flip && geometry ? { ...geometry, backUp } : undefined,
          );
        let result = build(carrier, false);
        if (typeof result !== 'string' && geometry) {
          const variants: Record<string, ArmPlan> = {};
          for (const tray of carrier ? [true, false] : [false]) {
            for (const back of task === 'load' ? [false, true] : [false]) {
              if (tray === carrier && !back) continue;
              const variant = build(tray, back);
              if (typeof variant === 'string') {
                result = variant;
                break;
              }
              variants[(tray ? 'pallet' : 'bare') + (back ? '-B' : '-A')] = variant;
            }
            if (typeof result === 'string') break;
          }
          if (
            typeof result !== 'string' &&
            p.circuits?.some((c) => c.kind === 'pallet' && c.stops.includes(machine!.id))
          ) {
            const empty = build(true, false, false);
            if (typeof empty === 'string') result = empty;
            else variants.empty = empty;
          }
          if (typeof result !== 'string') result.variants = variants;
        }
        if (typeof result === 'string') issue([a.id, arm.id, b.id], result);
        else layout.plans[keyOfPlan(arm.id, a.id, b.id)] = result;
      }
    if (
      tendingArms.has(arm.id) &&
      (!upstream.some((d) => !d.robotTended) || !downstream.some((d) => !d.robotTended))
    )
      issue([arm.id], '请为加工单元连接来料位和出料位');
  }
  for (const d of p.devices.filter(productive)) {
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
