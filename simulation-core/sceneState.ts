import type { Device, Point, Project } from './project';
import type { Layout } from './layout';
import type { Part, Snapshot } from './engine';
import { transferStroke } from './transferTable';
import { atDistance } from './route';
import { carrierPosition } from './carrier';
import type { Drawing } from './spacers';
import type { Kit } from './vehicle';
import { vehicleScene } from './vehicleScene';
import { beltPoint, followBelt, materialPoint, unitProgress as progress } from './materialFlow';
import { feedCycle, feedDimensions, feedLocal, feedMode, feedWorld, type FeedPose } from './sourceFeed';
import {
  between,
  carrierHeight,
  carrierSeat,
  clamp01,
  mix,
  partHalfHeight,
  raised,
  stationPoint,
  support,
  type XYZ,
} from './geometry';

export interface DevicePose {
  thickness?: number;
  eject?: number;
  isolated?: number;
  progress: number;
  position: Point;
  hasCarrier?: boolean;
  processPayload?: boolean;
  chainLift?: number;
  feed?: FeedPose;
  phase: string;
}
export interface VisiblePart {
  vehicleShape?: Kit | 'body';
  kitCarrier?: { point: XYZ; yaw: number };
  carId?: number;
  yaw?: number;
  drawing?: Drawing;
  thickness?: number;
  id: number;
  owner: string;
  point: XYZ;
  finishMachined?: boolean;
  frontMachined?: boolean;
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
          drawing: part.spacer?.drawing,
          thickness: part.spacer?.thickness,
          finishMachined: part.finishMachined,
          frontMachined: part.frontMachined,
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
  if (project.product === 'ev-assembly') return vehicleScene(project, after, before, alpha);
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
            thickness:
              old.visible.thickness !== undefined && now.visible.thickness !== undefined
                ? mix(old.visible.thickness, now.visible.thickness, alpha)
                : now.visible.thickness,
            finishMachined: alpha < 1 ? old.visible.finishMachined : now.visible.finishMachined,
            frontMachined: alpha < 1 ? old.visible.frontMachined : now.visible.frontMachined,
            point: between(old.visible.point, now.visible.point, alpha),
          }
        : now.visible,
    );
  }
  for (const [id, old] of previous) if (!current.has(id) && alpha < 1) parts.set(id, old.visible);
  const snapshotItems = alpha < 1 ? previous : current;
  const sourceTrays = new Map<number, VisiblePart>();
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
      phase: '',
    };
    stations[d.id] = pose;
    pose.thickness = (u.active ?? u.queue[0])?.spacer?.thickness;
    pose.hasCarrier = !!(u.active ?? u.queue[0])?.tray;
    if (d.spacerOperation === 'gauge') {
      const from = v.rejectLeft ? 1 - v.rejectLeft / 4 : 0;
      const to = u.rejectLeft ? 1 - u.rejectLeft / 4 : v.rejectLeft ? 1 : 0;
      pose.eject = mix(from, to, alpha);
      pose.isolated = (alpha < 1 ? v : u).isolated ?? 0;
    }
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
      pose.hasCarrier = !!payload?.tray;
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
    if (d.kind === 'transfer') {
      const owner = v.active ? v : u,
        part = owner.active;
      if (part?.entry && owner.exit) {
        const stroke = transferStroke(d, part.entry, owner.exit, f);
        pose.chainLift = stroke.raised;
        pose.phase = stroke.label;
        if (parts.has(part.id) && (same || alpha < 1 || u.active?.id === part.id))
          parts.get(part.id)!.point = stroke.point;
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
    for (const [id, part] of parts) {
      if (id < 0) parts.delete(id);
      else {
        const item = (snapshotItems.get(id) ?? current.get(id))?.part;
        if (item?.tray) part.point = raised(part.point, carrierSeat);
      }
    }
  }
  for (const part of parts.values())
    if (part.thickness !== undefined) {
      part.point = raised(part.point, part.thickness / 2e6 - partHalfHeight);
      const pose = stations[part.owner];
      if (pose?.eject) {
        const d = project.devices.find((x) => x.id === part.owner)!;
        const stroke = isolationStroke(pose.eject);
        const yaw = (d.yaw * Math.PI) / 180;
        part.point[0] += (Math.sin(yaw) * stroke.z * d.depth * d.scale) / 1.35;
        part.point[2] += (Math.cos(yaw) * stroke.z * d.depth * d.scale) / 1.35;
        part.point[1] += (stroke.y * d.height * d.scale) / 1.9;
      }
    }
  return { stations, parts, trays };
}
export function isolationStroke(t: number) {
  const step = (a: number, b: number) => {
    const q = clamp01((t - a) / (b - a));
    return q * q * (3 - 2 * q);
  };
  return { z: 0.47 * step(0.34, 0.68), y: 0.13 * step(0.16, 0.34) - 0.147 * step(0.68, 0.84) };
}
export const trayInstanceLabel = (id: number) => 0xf00000 + id;
