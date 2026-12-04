import type { Device, Point, Project } from './project';
import type { Layout } from './layout';
import type { Part, Snapshot } from './engine';
import { atArm, cellPose, keyOfPlan, restPose, selectedPlan, tip } from './armMotion';
import { atDistance } from './route';
import { carrierPosition } from './carrier';
import { beltPoint, followBelt, materialPoint, unitProgress as progress } from './materialFlow';
import { feedCycle, feedDimensions, feedLocal, feedMode, feedWorld, type FeedPose } from './sourceFeed';
import {
  between,
  backFaceCell,
  carrierHeight,
  carrierSeat,
  clamp01,
  mix,
  partHalfHeight,
  raised,
  ringGripHeight,
  smooth,
  stationPoint,
  support,
  type XYZ,
} from './geometry';

export interface DevicePose {
  progress: number;
  position: Point;
  joints: number[];
  aperture: number;
  hasCarrier?: boolean;
  processPayload?: boolean;
  fixtureClosed?: number;
  turnAngle?: number;
  turnClamp?: number;
  feed?: FeedPose;
  phase: string;
}
export interface VisiblePart {
  id: number;
  owner: string;
  point: XYZ;
  finishMachined?: boolean;
  frontMachined?: boolean;
  backMachined?: boolean;
  angle?: number;
  axisYaw?: number;
}
export interface SceneState {
  stations: Record<string, DevicePose>;
  parts: Map<number, VisiblePart>;
  trays: Map<number, VisiblePart>;
}
function partsOf(project: Project, layout: Layout, s: Snapshot) {
  const result = new Map<number, { visible: VisiblePart; part: Part; active: boolean }>();
  for (const d of project.devices) {
    const u = s.units[d.id];
    if (!u) continue;
    for (const part of u.active ? [u.active, ...u.queue] : u.queue) {
      const active = u.active === part;
      const point = materialPoint(d, u, part, active ? progress(u) : 0, layout);
      result.set(part.id, {
        visible: {
          id: part.id,
          owner: d.id,
          point,
          finishMachined: part.finishMachined,
          frontMachined: part.frontMachined,
          backMachined: part.backMachined,
          angle: part.backUp ? Math.PI : 0,
          axisYaw: part.turnYaw,
        },
        part,
        active,
      });
    }
  }
  return result;
}
export function sceneState(
  project: Project,
  layout: Layout,
  after: Snapshot,
  before = after,
  alpha = 1,
): SceneState {
  alpha = clamp01(alpha);
  const current = partsOf(project, layout, after);
  const previous = before === after ? current : partsOf(project, layout, before);
  const parts = new Map<number, VisiblePart>();
  const stations: Record<string, DevicePose> = {};
  for (const [id, now] of current) {
    const old = previous.get(id);
    if (!old && before !== after && alpha < 1) continue;
    parts.set(
      id,
      old
        ? {
            ...now.visible,
            owner: alpha < 1 ? old.visible.owner : now.visible.owner,
            finishMachined: alpha < 1 ? old.visible.finishMachined : now.visible.finishMachined,
            frontMachined: alpha < 1 ? old.visible.frontMachined : now.visible.frontMachined,
            backMachined: alpha < 1 ? old.visible.backMachined : now.visible.backMachined,
            axisYaw: alpha < 1 ? old.visible.axisYaw : now.visible.axisYaw,
            angle: alpha < 1 ? old.visible.angle : now.visible.angle,
            point: between(old.visible.point, now.visible.point, alpha),
          }
        : now.visible,
    );
  }
  for (const [id, old] of previous) if (!current.has(id) && alpha < 1) parts.set(id, old.visible);
  const fixtures = new Map<string, { closed: number; carrier: boolean }>();
  const sourceTrays = new Map<number, VisiblePart>();
  const cellParts = new Map<number, Pick<VisiblePart, 'point' | 'angle' | 'axisYaw'>>();
  const turning = new Map<string, { angle: number; clamp: number }>();
  const snapshotItems = alpha < 1 ? previous : current;
  const parked = new Map<number, VisiblePart>();
  for (const { part } of snapshotItems.values()) {
    if (!part.tray || !part.parkedAt) continue;
    const station = project.devices.find((d) => d.id === part.parkedAt)!;
    parked.set(part.tray, {
      id: part.tray,
      owner: station.id,
      point: raised(backFaceCell(station).dock, -partHalfHeight),
    });
  }
  for (const d of project.devices) {
    const u = after.units[d.id],
      v = before.units[d.id] ?? u;
    if (!u) continue;
    const same = !!u.active && u.active.id === v.active?.id;
    const f = same
      ? mix(progress(v), progress(u), alpha)
      : v.active
        ? mix(progress(v), 1, alpha)
        : progress(u);
    const pose: DevicePose = {
      progress: f,
      position: [d.x, d.z],
      joints: d.kind === 'robot' ? restPose(d) : d.joints,
      aperture: 1,
      phase: '',
    };
    stations[d.id] = pose;
    if (d.kind === 'source') {
      const snapshot = alpha < 1 ? before : after;
      const unit = snapshot.units[d.id];
      const item = unit.active ?? unit.queue[0];
      const mode = feedMode(item),
        h = feedDimensions(d);
      // The first frame of a release coincides with the staged blank. On the last tick of a
      // stroke, follow the old mechanism all the way to its stop before changing ownership.
      const t = alpha === 1 || before === after ? progress(unit) : unit.active ? f : 0;
      const inlet = item?.entry ? feedLocal(d, item.entry) : undefined;
      const outlet = feedLocal(d, support(d, layout.workStops[d.id]?.outlet ?? 1))[0];
      const feed = feedCycle(h, mode, t, !!item?.tray, outlet, inlet);
      pose.feed = feed;
      if (mode === 'pass' && inlet)
        feed.feedTravel = feedLocal(d, stationPoint(d, t, item!.entry, layout.workStops[d.id]))[0] - inlet[0];
      feed.feedTravel += unit.feedTravel ?? 0;
      pose.phase =
        mode === 'feed'
          ? t < 0.14
            ? '夹取毛坯'
            : t < 0.54
              ? '移至装料位'
              : t < 0.68
                ? '松爪落座'
                : '辊道送出'
          : mode === 'return'
            ? '回收空托盘'
            : mode === 'pass'
              ? '返修件过站'
              : '等待投料';
      if (item && (mode === 'feed' || mode === 'return')) {
        const visible = parts.get(item.id);
        if (mode === 'feed' && visible) {
          visible.point = feedWorld(d, feed.blank);
          if (item.tray) visible.point[1] -= carrierSeat; // Seat offset is applied once below.
        }
        if (item.tray)
          sourceTrays.set(item.tray, { id: item.tray, owner: d.id, point: feedWorld(d, feed.tray) });
      }
      const pool = snapshot.trayPools?.[d.id] ?? [];
      pool.forEach((id, i) =>
        sourceTrays.set(id, {
          id,
          owner: d.id,
          point: feedWorld(d, [
            h.x,
            h.shelf + (pool.length - 1 - i) * carrierHeight + feed.stackLift,
            h.bankZ,
          ]),
        }),
      );
    }
    if (d.kind === 'cnc' || d.kind === 'assembly') {
      const held = alpha < 1 ? v : u;
      const payload = held.active ?? held.queue[0];
      if (d.robotTended) pose.fixtureClosed = payload ? 1 : 0;
      pose.hasCarrier = !!payload?.tray && !payload.parkedAt;
      pose.processPayload =
        !!payload && payload.id > 0 && (!payload.reworkStation || payload.reworkStation === d.id);
    }
    if (d.kind === 'agv') {
      const route = layout.routes[d.id];
      if (same) pose.position = carrierPosition(route, f);
      else if (v.returnLeft)
        pose.position = atDistance(route, mix(v.returnLeft, u.returnLeft ?? 0, alpha) / v.returnTotal!);
      else
        pose.position = [mix(v.position[0], u.position[0], alpha), mix(v.position[1], u.position[1], alpha)];
    }
    if (d.kind === 'robot') {
      const j = u.job ?? v.job;
      if (j) {
        const plan = selectedPlan(layout.plans[keyOfPlan(d.id, j.from, j.to)], j.variant);
        if (plan) {
          const start = v.job?.partId === j.partId && v.job.from === j.from ? v.job.elapsed : 0;
          const end = u.job?.elapsed ?? (start < plan.gripAt ? 0 : plan.duration);
          const t = mix(start, end, alpha),
            arm = atArm(plan, t);
          pose.joints = arm.joints;
          pose.aperture = arm.aperture;
          pose.phase = u.job?.retreat || v.job?.retreat ? '退出取件区' : arm.label;
          const item = (current.get(j.partId) ?? previous.get(j.partId))?.part;
          const handling = plan.cell && cellPose(plan, t);
          pose.hasCarrier = handling ? handling.carrier : !!item?.tray;
          if (plan.fixtureAt && plan.task) {
            const [start, end] = plan.fixtureAt;
            const closed = smooth((t - start) / (end - start));
            fixtures.set(plan.task === 'load' ? plan.to : plan.from, {
              closed: plan.task === 'load' ? closed : 1 - closed,
              carrier: plan.cell ? false : pose.hasCarrier,
            });
          }
          const part = parts.get(j.partId);
          if (part && t >= plan.gripAt && t <= plan.releaseAt) {
            const tcp = tip(d, arm.joints);
            part.point = tcp;
            if (plan.cell && handling) {
              const cell = plan.cell,
                station = plan.task === 'load' ? j.to : j.from;
              const point = handling.atNest
                ? cell.pivot
                : handling.atDock
                  ? raised(cell.dock, carrierSeat)
                  : raised(tcp, handling.carrier ? carrierSeat : -ringGripHeight);
              const axisYaw = cell.nest
                ? (project.devices.find((x) => x.id === station)!.yaw * Math.PI) / 180
                : item?.turnYaw;
              cellParts.set(j.partId, { point, angle: handling.angle, axisYaw });
              if (handling.atNest || handling.atDock) part.owner = station;
              if (item?.tray && cell.dockTimes) {
                const docked = plan.task === 'load' ? t >= cell.dockTimes[0] : t <= cell.dockTimes[2];
                parked.set(item.tray, {
                  id: item.tray,
                  owner: docked ? station : d.id,
                  point: raised(docked ? cell.dock : tcp, -partHalfHeight),
                });
              }
            }
          }
          if (plan.cell?.nest) turning.set(j.to, { angle: handling!.rotor, clamp: handling!.clamp });
        }
      }
    } else if (d.kind === 'conveyor') {
      let head: Part | undefined,
        headF = 0;
      for (const item of v.active ? [v.active, ...v.queue] : v.queue) {
        const next = current.get(item.id),
          sameBelt = next?.visible.owner === d.id;
        const start = item.belt ?? 0;
        // A curved or offset entry is nonlinear. Interpolating only the two ticks can
        // otherwise let a following load run into its leader between those ticks.
        let at = mix(start, sameBelt ? (next!.part.belt ?? 0) : 1, alpha);
        if (head && at > start) at = Math.max(start, Math.min(at, followBelt(d, layout, head, headF, item)));
        if (sameBelt || (start < 1 && alpha < 1)) {
          const visible = parts.get(item.id);
          if (visible) visible.point = beltPoint(d, item, at, layout);
        }
        head = item;
        headF = at;
      }
    } else if (same && (!pose.feed || pose.feed.mode === 'pass')) {
      parts.get(u.active!.id)!.point = materialPoint(d, u, u.active!, f, layout);
    }
  }
  for (const [id, fixture] of fixtures) {
    stations[id].fixtureClosed = fixture.closed;
    stations[id].hasCarrier = fixture.carrier;
  }
  for (const [id, turn] of turning) {
    stations[id].turnAngle = turn.angle;
    stations[id].turnClamp = turn.clamp;
  }
  // Tray identity survives unloading, reloading and stacking in the source magazine.
  const trayPositions = (items: ReturnType<typeof partsOf>) => {
    const trays = new Map<number, { pose: VisiblePart; payload?: number }>();
    for (const [payload, { part, visible }] of items) {
      if (part.tray) trays.set(part.tray, { pose: { ...visible, id: part.tray }, payload });
    }
    return trays;
  };
  const trays = new Map<number, VisiblePart>();
  if (after.trayPools) {
    const next = trayPositions(current),
      old = before === after ? next : trayPositions(previous);
    for (const [id, item] of next) {
      const prior = old.get(id) ?? item;
      const tracking =
        item.payload !== undefined && prior.payload === item.payload ? parts.get(item.payload) : undefined;
      const point = tracking
        ? ([...tracking.point] as XYZ)
        : between(prior.pose.point, item.pose.point, alpha);
      point[1] -= partHalfHeight;
      trays.set(id, { id, owner: alpha < 1 ? prior.pose.owner : item.pose.owner, point });
    }
    for (const [id, tray] of sourceTrays) trays.set(id, tray);
    for (const [id, tray] of parked) trays.set(id, tray);
    for (const [id, part] of parts) {
      if (id < 0) parts.delete(id);
      else {
        const item = (snapshotItems.get(id) ?? current.get(id))?.part;
        if (item?.tray && !item.parkedAt) part.point = raised(part.point, carrierSeat);
      }
    }
  }
  for (const [id, pose] of cellParts) Object.assign(parts.get(id)!, pose);
  return { stations, parts, trays };
}
export const trayInstanceLabel = (id: number) => 0xf00000 + id;
