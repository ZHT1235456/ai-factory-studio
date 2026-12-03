import { Vector3 } from 'three';
import { forward, interpolate, limits } from './kinematics';
import {
  between,
  carrierRadius,
  carrierSeat,
  clamp01,
  distance,
  inside,
  local,
  partRadius,
  partHalfHeight,
  raised,
  ringGripHeight,
  scales,
  smooth,
  world,
  type Box2,
  type XYZ,
} from './geometry';
import type { Device } from './project';

export interface ArmStop {
  t: number;
  joints: number[];
  aperture: number;
  label: string;
}
export interface ArmPlan {
  robot: string;
  task?: 'load' | 'unload';
  from: string;
  to: string;
  pick: XYZ;
  place: XYZ;
  stops: ArmStop[];
  gripAt: number;
  fixtureAt?: [number, number];
  releaseAt: number;
  duration: number;
  sweep: Box2;
  cell?: CellCycle;
  variants?: Record<string, ArmPlan>;
}
export interface CellGeometry {
  dock: XYZ;
  pivot: XYZ;
}
interface CellCycle extends CellGeometry {
  withTray: boolean;
  backUp: boolean;
  // Land, open fully, close the new grip. At both ends the carrier is at rest on the dock.
  dockTimes?: [number, number, number];
  nest?: {
    seat: number;
    clamped: number;
    clear: number;
    turned: number;
    grip: number;
    free: number;
    away: number;
    reset: number;
  };
}
export function selectedPlan(plan: ArmPlan | undefined, variant?: string) {
  return variant ? plan?.variants?.[variant] : plan;
}
export function payloadVariant(plan: ArmPlan, part: { id: number; tray?: number; backUp?: boolean }) {
  if (!plan.cell) return;
  if (part.id < 0) return 'empty';
  if (!!part.tray === plan.cell.withTray && (plan.task === 'unload' || !!part.backUp === plan.cell.backUp))
    return;
  return (part.tray ? 'pallet' : 'bare') + (plan.task === 'load' && part.backUp ? '-B' : '-A');
}
export function cellPose(plan: ArmPlan, t: number) {
  const cell = plan.cell!;
  const loading = plan.task === 'load',
    dock = cell.dockTimes,
    nest = cell.nest;
  const carrier = !!dock && (loading ? t < dock[1] : t >= dock[1]);
  const atDock = !!dock && t >= dock[0] && t <= dock[2];
  const atNest = !!nest && t >= nest.seat && t <= nest.free;
  const turn = nest ? smooth((t - nest.clear) / (nest.turned - nest.clear)) : 0;
  const reset = nest ? smooth((t - nest.away) / (nest.reset - nest.away)) : 0;
  return {
    carrier,
    atDock,
    atNest,
    angle: (cell.backUp || !loading ? 1 : turn) * Math.PI,
    rotor: (turn - reset) * Math.PI,
    clamp: nest
      ? smooth((t - nest.seat) / (nest.clamped - nest.seat)) -
        smooth((t - nest.grip) / (nest.free - nest.grip))
      : 0,
  };
}
const radians = Math.PI / 180;
export const keyOfPlan = (robot: string, from: string, to: string) => JSON.stringify([robot, from, to]);
export function restPose(d: Device) {
  return d.joints.map((v, i) => Math.max(-d.travel, limits[i][0], Math.min(v, d.travel, limits[i][1])));
}
export function parkedArm(d: Device): Box2[] {
  const frames: Vector3[] = [];
  const tcp = new Vector3().setFromMatrixPosition(forward(restPose(d), frames));
  const points = [...frames, tcp].map((v) => world(d, v.toArray() as XYZ));
  return points.slice(1).map((b, i) => {
    const a = points[i],
      pad = (i < 3 ? 0.08 : 0.045) * Math.max(...scales(d));
    return {
      x: (a[0] + b[0]) / 2,
      z: (a[2] + b[2]) / 2,
      hx: Math.hypot(b[0] - a[0], b[2] - a[2]) / 2 + pad,
      hz: pad,
      yaw: Math.atan2(a[2] - b[2], b[0] - a[0]),
      base: Math.min(a[1], b[1]) - pad,
      top: Math.max(a[1], b[1]) + pad,
    };
  });
}
export function tip(d: Device, joints: number[]): XYZ {
  return world(d, new Vector3().setFromMatrixPosition(forward(joints)).toArray() as XYZ);
}
function allowed(d: Device, q: number[]) {
  return q.every(
    (v, i) =>
      Number.isFinite(v) &&
      Math.abs(v) <= d.travel + 0.0001 &&
      v >= limits[i][0] - 0.0001 &&
      v <= limits[i][1] + 0.0001,
  );
}
const arc = (a: number) => ((a + 540) % 360) - 180;
function down(d: Device, point: XYZ, previous: number[], winding: number): number[] | undefined {
  const [x, y, z] = local(d, point),
    radial = Math.hypot(x, z),
    vertical = y - 0.55 + 0.43;
  const cosine = (radial * radial + vertical * vertical - 0.71 * 0.71 - 0.7 * 0.7) / (2 * 0.71 * 0.7);
  if (Math.abs(cosine) > 1) return;
  const options: number[][] = [];
  // Both radial directions and elbow branches are considered, with the tool pointing vertically down.
  for (const sign of [1, -1])
    for (const bend of [1, -1]) {
      const elbow = bend * Math.acos(cosine),
        shoulder =
          Math.atan2(sign * radial, vertical) -
          Math.atan2(0.7 * Math.sin(elbow), 0.71 + 0.7 * Math.cos(elbow));
      const q = [
        arc(Math.atan2(sign * z, -sign * x) / radians),
        shoulder / radians,
        elbow / radians,
        0,
        arc(180 - (shoulder + elbow) / radians),
        0,
      ];
      if (allowed(d, q) && Math.abs(q[1] + q[2] + q[4] - winding) < 0.001) options.push(q);
    }
  const cost = (q: number[]) => q.reduce((s, a, i) => s + (a - previous[i]) ** 2, 0);
  return options.sort((a, b) => cost(a) - cost(b))[0];
}
export function atArm(plan: ArmPlan, t: number) {
  t = Math.max(0, Math.min(t, plan.duration));
  const idx = plan.stops.findIndex((s) => s.t >= t);
  const b = plan.stops[idx < 0 ? plan.stops.length - 1 : idx],
    a = plan.stops[Math.max(0, idx - 1)];
  const f = clamp01((t - a.t) / Math.max(0.001, b.t - a.t));
  return {
    joints: interpolate(a.joints, b.joints, f),
    aperture: a.aperture + (b.aperture - a.aperture) * f,
    label: b.label,
  };
}
function armBranch(
  robot: Device,
  from: string,
  to: string,
  pick: XYZ,
  place: XYZ,
  obstacles: { id: string; box: Box2 }[],
  withCarrier: boolean,
  task: ArmPlan['task'],
  winding: number,
  guided: boolean,
  detour = false,
  cellSpec?: CellGeometry & { backUp: boolean },
): ArmPlan | string {
  const scale = scales(robot),
    lift = 0.18 * scale[1];
  if (0.18 * Math.min(scale[0], scale[2]) < (withCarrier ? carrierRadius : partRadius) + 0.012)
    return '夹爪开口不足以包住工件或托盘';
  const home = restPose(robot);
  const hover = (v: XYZ): XYZ => [v[0], v[1] + lift, v[2]];
  const stops: ArmStop[] = [{ t: 0, joints: home, aperture: 1, label: '待命' }];
  const add = (joints: number[], aperture: number, label: string, dwell = 0) => {
    const last = stops.at(-1)!;
    const swing = Math.max(
      ...joints.map((val, i) => Math.abs(val - last.joints[i]) / [95, 85, 90, 135, 120, 160][i]),
    );
    const seconds = Math.max(1, dwell, Math.ceil(swing * 1.875));
    stops.push({ t: last.t + seconds, joints, aperture, label });
  };
  const aim = (v: XYZ, aperture: number, label: string) => {
    const q = down(robot, v, stops.at(-1)!.joints, winding);
    if (!q) return false;
    add(q, aperture, label);
    return true;
  };
  const cell: CellCycle | undefined = cellSpec && { ...cellSpec, withTray: withCarrier };
  const first = cell && (!withCarrier || task === 'unload') ? raised(pick, ringGripHeight) : pick;
  const last = cell && (!withCarrier || task === 'load') ? raised(place, ringGripHeight) : place;
  if (guided) {
    const approach = down(robot, hover(first), home, winding);
    if (!approach) return '取件点上方超出关节行程';
    add([approach[0], ...home.slice(1)], 1, '转向取件点');
  }
  if (!aim(hover(first), 1, '接近取件点') || !aim(first, 1, '下降取件'))
    return '取件点或上方进给位置超出关节行程';
  add(stops.at(-1)!.joints, 0, '夹紧确认');
  const gripAt = stops.at(-1)!.t;
  let fixtureAt: [number, number] | undefined;
  const fixture = (label: string) => {
    const start = stops.at(-1)!.t;
    add(stops.at(-1)!.joints, 0, label);
    fixtureAt = [start, stops.at(-1)!.t];
  };
  if (task === 'unload') fixture('工装松夹');
  const move = (a: XYZ, b: XYZ, label: string, lifted = false) => {
    const mid = hover(between(a, b, 0.5));
    if (detour) {
      mid[0] += 0.45 * (robot.x - mid[0]);
      mid[2] += 0.45 * (robot.z - mid[2]);
    }
    const bypass = (v: XYZ): XYZ => [
      v[0] + mid[0] - (a[0] + b[0]) / 2,
      v[1] + lift,
      v[2] + mid[2] - (a[2] + b[2]) / 2,
    ];
    return (
      (lifted || aim(hover(a), 0, '提起工件')) &&
      (!detour || aim(bypass(a), 0, '避开上料架')) &&
      (!guided || aim(mid, 0, '转运工件')) &&
      (!detour || aim(bypass(b), 0, '接近交接位')) &&
      aim(hover(b), 0, cell ? label : '转运工件') &&
      aim(b, 0, label)
    );
  };
  const time = () => stops.at(-1)!.t;
  const dwell = (aperture: number, label: string, seconds = 1) => {
    add(stops.at(-1)!.joints, aperture, label, seconds);
    return time();
  };
  let here = first,
    lifted = false;
  if (cell && withCarrier) {
    const bare = raised(cell.dock, carrierSeat + ringGripHeight);
    const a = task === 'load' ? cell.dock : bare,
      b = task === 'load' ? bare : cell.dock;
    if (!move(here, a, task === 'load' ? '将原托盘放到停靠座' : '成品放回原托盘')) return '托盘停靠座不可达';
    const land = time(),
      open = dwell(1, '松开夹爪');
    if (
      !aim(raised(a, 0.13), 1, '退出换抓') ||
      !aim(b, 1, task === 'load' ? '对准环件外圆' : '对准托盘定位颈')
    )
      return '托盘换抓位置不可达';
    cell.dockTimes = [land, open, dwell(0, task === 'load' ? '夹紧裸环件' : '夹紧原托盘')];
    here = b;
  }
  if (cell && task === 'load' && !cell.backUp) {
    const at = raised(cell.pivot, ringGripHeight);
    if (!move(here, at, '环件放入翻面座')) return '翻面座不可达';
    const seat = time(),
      clamped = dwell(0, '翻面座夹紧外圆');
    dwell(1, '松开夹爪');
    if (!aim(hover(at), 1, '夹爪退出回转范围')) return '翻面退让位置不可达';
    const clear = time(),
      turned = dwell(1, '翻面座回转 180°', 3);
    if (!aim(at, 1, '对准背面朝上的环件')) return '翻面后换抓位置不可达';
    const grip = dwell(0, '重新夹紧环件'),
      free = dwell(0, '翻面座松夹');
    if (!aim(hover(at), 0, '提起背面朝上的环件')) return '翻面后提起位置不可达';
    cell.nest = { seat, clamped, clear, turned, grip, free, away: time(), reset: 0 };
    here = at;
    lifted = true;
  }
  if (!move(here, last, cell && task === 'load' ? '将背面朝上的环件放入夹具' : '下降放件', lifted))
    return '放件点或上方进给位置超出关节行程';
  if (cell?.nest) cell.nest.reset = time();
  if (task === 'load') fixture('工装夹紧');
  add(stops.at(-1)!.joints, 1, '松开夹爪');
  const releaseAt = stops.at(-1)!.t;
  if (!aim(hover(last), 1, '退出放件点')) return '退让位置不可达';
  if (guided) add([stops.at(-1)!.joints[0], ...home.slice(1)], 1, '收回机械臂');
  add(home, 1, '返回待命');
  const stretch = Math.max(1, robot.cycle / stops.at(-1)!.t);
  for (const stop of stops) stop.t = Math.ceil(stop.t * stretch);
  if (cell?.dockTimes)
    cell.dockTimes = cell.dockTimes.map((t) => Math.ceil(t * stretch)) as [number, number, number];
  if (cell?.nest)
    for (const key of Object.keys(cell.nest) as (keyof typeof cell.nest)[])
      cell.nest[key] = Math.ceil(cell.nest[key] * stretch);
  const plan: ArmPlan = {
    robot: robot.id,
    from,
    to,
    pick,
    place,
    cell,
    stops,
    ...(task && fixtureAt
      ? {
          task,
          fixtureAt: [Math.ceil(fixtureAt[0] * stretch), Math.ceil(fixtureAt[1] * stretch)] as [
            number,
            number,
          ],
        }
      : {}),
    gripAt: Math.ceil(gripAt * stretch),
    releaseAt: Math.ceil(releaseAt * stretch),
    duration: stops.at(-1)!.t,
    sweep: { x: 0, z: 0, hx: 0, hz: 0, yaw: 0, base: 0, top: 0 },
  };
  const low: XYZ = [Infinity, Infinity, Infinity],
    high: XYZ = [-Infinity, -Infinity, -Infinity];
  // Sample each joint-space segment independently of configured dwell time.
  for (let k = 1; k < stops.length; k++) {
    const a = stops[k - 1],
      b = stops[k];
    const steps = Math.max(1, Math.ceil(Math.max(...b.joints.map((v, i) => Math.abs(v - a.joints[i]))) / 4));
    for (let i = 0; i <= steps; i++) {
      const q = interpolate(a.joints, b.joints, i / steps),
        frames: Vector3[] = [];
      const tcp = new Vector3().setFromMatrixPosition(forward(q, frames));
      const links = [...frames, tcp].map((v) => world(robot, v.toArray() as XYZ));
      for (let j = 1; j < links.length; j++) {
        const start = links[j - 1],
          end = links[j],
          n = Math.max(1, Math.ceil(distance(start, end) / 0.1));
        const radius =
          j === links.length - 1
            ? Math.min(0.03, 0.035 * Math.min(...scale))
            : (j < 4 ? 0.074 : 0.035) * Math.min(...scale);
        for (let h = 1; h <= n; h++) {
          const p = between(start, end, h / n);
          for (let axis = 0; axis < 3; axis++) {
            low[axis] = Math.min(low[axis], p[axis] - radius);
            high[axis] = Math.max(high[axis], p[axis] + radius);
          }
          if (p[1] < radius) return '机械臂运动轨迹接触地面';
          const hit = obstacles.find((o) => inside(o.box, p, radius));
          if (hit)
            return b.label + '时与 ' + hit.id + ' 干涉（' + p.map((v) => v.toFixed(2)).join(', ') + ' m）';
        }
      }
      const time = a.t + ((b.t - a.t) * i) / steps;
      if (time >= plan.gripAt && time <= plan.releaseAt) {
        const handling = cell && cellPose(plan, time);
        const carriedTray = handling ? handling.carrier : withCarrier;
        if (handling?.atNest || handling?.atDock) continue;
        const [x, tcpY, z] = links.at(-1)!;
        const y = tcpY - (cell && !carriedTray ? ringGripHeight : 0);
        const bottom = y - partHalfHeight,
          top = y + partHalfHeight + (carriedTray ? carrierSeat : 0);
        const radius = carriedTray ? carrierRadius : partRadius;
        const hit = obstacles.find(({ box }) => {
          if (bottom >= box.top - 0.0001 || top <= box.base + 0.0001) return false;
          const dx = x - box.x,
            dz = z - box.z,
            c = Math.cos(box.yaw),
            s = Math.sin(box.yaw);
          const ex = Math.max(0, Math.abs(c * dx - s * dz) - box.hx);
          const ez = Math.max(0, Math.abs(s * dx + c * dz) - box.hz);
          return ex * ex + ez * ez < radius * radius;
        });
        if (hit)
          return '所持工件与 ' + hit.id + ' 干涉（' + [x, y, z].map((v) => v.toFixed(2)).join(', ') + ' m）';
      }
    }
  }
  plan.sweep = {
    x: (low[0] + high[0]) / 2,
    z: (low[2] + high[2]) / 2,
    hx: (high[0] - low[0]) / 2 + 0.1,
    hz: (high[2] - low[2]) / 2 + 0.1,
    yaw: 0,
    base: low[1] - 0.1,
    top: high[1] + 0.1,
  };
  return plan;
}
export function armPlan(
  robot: Device,
  from: string,
  to: string,
  pick: XYZ,
  place: XYZ,
  obstacles: { id: string; box: Box2 }[],
  withCarrier = false,
  task?: ArmPlan['task'],
  feeder = false,
  cell?: CellGeometry & { backUp: boolean },
): ArmPlan | string {
  // +180° and -180° both point down at a stop. Mixing them flips the payload between stops.
  const options = [180, -180].map((w) => {
    const direct = armBranch(
      robot,
      from,
      to,
      pick,
      place,
      obstacles,
      withCarrier,
      task,
      w,
      false,
      false,
      cell,
    );
    if (typeof direct !== 'string' || !direct.includes('干涉')) return direct;
    const guided = armBranch(
      robot,
      from,
      to,
      pick,
      place,
      obstacles,
      withCarrier,
      task,
      w,
      true,
      false,
      cell,
    );
    if (typeof guided === 'string' && feeder && guided.includes('干涉')) {
      const around = armBranch(
        robot,
        from,
        to,
        pick,
        place,
        obstacles,
        withCarrier,
        task,
        w,
        true,
        true,
        cell,
      );
      if (typeof around !== 'string') return around;
    }
    return guided;
  });
  const valid = options.filter((p): p is ArmPlan => typeof p !== 'string');
  return valid.sort((a, b) => a.duration - b.duration)[0] ?? [...new Set(options)].join(' / ');
}
