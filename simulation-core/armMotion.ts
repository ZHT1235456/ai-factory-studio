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
  scales,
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
  if (guided) {
    const approach = down(robot, hover(pick), home, winding);
    if (!approach) return '取件点上方超出关节行程';
    add([approach[0], ...home.slice(1)], 1, '转向取件点');
  }
  if (!aim(hover(pick), 1, '接近取件点') || !aim(pick, 1, '下降取件'))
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
  const mid = hover(between(pick, place, 0.5));
  if (detour) {
    mid[0] += 0.45 * (robot.x - mid[0]);
    mid[2] += 0.45 * (robot.z - mid[2]);
  }
  const bypass = (v: XYZ): XYZ => [
    v[0] + mid[0] - (pick[0] + place[0]) / 2,
    v[1] + lift,
    v[2] + mid[2] - (pick[2] + place[2]) / 2,
  ];
  if (
    !aim(hover(pick), 0, '提起工件') ||
    (detour && !aim(bypass(pick), 0, '避开上料架')) ||
    (guided && !aim(mid, 0, '转运工件')) ||
    (detour && !aim(bypass(place), 0, '接近交接位')) ||
    !aim(hover(place), 0, '转运工件') ||
    !aim(place, 0, '下降放件')
  )
    return '放件点或上方进给位置超出关节行程';
  if (task === 'load') fixture('工装夹紧');
  add(stops.at(-1)!.joints, 1, '松开夹爪');
  const releaseAt = stops.at(-1)!.t;
  if (!aim(hover(place), 1, '退出放件点')) return '退让位置不可达';
  if (guided) add([stops.at(-1)!.joints[0], ...home.slice(1)], 1, '收回机械臂');
  add(home, 1, '返回待命');
  const stretch = Math.max(1, robot.cycle / stops.at(-1)!.t);
  for (const stop of stops) stop.t = Math.ceil(stop.t * stretch);
  const plan: ArmPlan = {
    robot: robot.id,
    from,
    to,
    pick,
    place,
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
        const [x, y, z] = links.at(-1)!;
        const bottom = y - partHalfHeight,
          top = y + partHalfHeight + (withCarrier ? carrierSeat : 0);
        const radius = withCarrier ? carrierRadius : partRadius;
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
): ArmPlan | string {
  // +180° and -180° both point down at a stop. Mixing them flips the payload between stops.
  const options = [180, -180].map((w) => {
    const direct = armBranch(robot, from, to, pick, place, obstacles, withCarrier, task, w, false);
    if (typeof direct !== 'string' || !direct.includes('干涉')) return direct;
    const guided = armBranch(robot, from, to, pick, place, obstacles, withCarrier, task, w, true);
    if (typeof guided === 'string' && feeder && guided.includes('干涉')) {
      const around = armBranch(robot, from, to, pick, place, obstacles, withCarrier, task, w, true, true);
      if (typeof around !== 'string') return around;
    }
    return guided;
  });
  const valid = options.filter((p): p is ArmPlan => typeof p !== 'string');
  return valid.sort((a, b) => a.duration - b.duration)[0] ?? [...new Set(options)].join(' / ');
}
