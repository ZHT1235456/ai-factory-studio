import type { Device, Project } from './project';
import type { Part, Snapshot } from './engine';
import type { SceneState, VisiblePart } from './sceneState';
import type { XYZ } from './geometry';
import {
  cellCenter,
  courseYaw,
  degrees,
  isFeeder,
  isKit,
  kitNames,
  onCell,
  sideNest,
  turnAt,
  wheelLiftHeight,
  type Kit,
} from './vehicle';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: XYZ, b: XYZ, t: number): XYZ => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const phase = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const ease = (p: number) => p * p * (3 - 2 * p);
const angle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const index = new WeakMap<Project, Map<string, Device>>();
function positions(p: Project, s: Snapshot): SceneState {
  let byId = index.get(p);
  if (!byId) {
    byId = new Map(p.devices.map((d) => [d.id, d]));
    index.set(p, byId);
  }
  const out: SceneState = { parts: new Map(), trays: new Map(), stations: {} };
  for (const d of p.devices) {
    const role = d.vehicleRole,
      u = s.units[d.id];
    if (!role || !u) continue;
    const part = u.active,
      progress = part ? 1 - u.remaining / u.duration : 0;
    const station = (out.stations[d.id] = {
      progress,
      position: [d.x, d.z] as [number, number],
      phase: u.reason ?? '',
      processPayload: !!part && !u.move && !u.done,
    });
    const add = (part: Part, point: XYZ, yaw: number, carId?: number, kind?: Kit | 'body') => {
      out.parts.set(part.id, { id: part.id, owner: d.id, point, yaw, carId, vehicleShape: kind });
    };
    const yaw = courseYaw(d);
    if (role === 'body' && !part && s.created - s.scrap < p.order && !out.parts.has(s.created + 1)) {
      const id = s.created + 1;
      out.parts.set(id, {
        id,
        owner: d.id,
        point: onCell(d, -d.width * 0.48),
        yaw,
        carId: id,
        vehicleShape: 'body',
      });
    }
    if (u.sideKit?.kit) {
      const kit = u.sideKit.kit,
        active = part?.car && role === kit && !u.done;
      const at = active ? ease(phase(progress, 0.16, 0.77)) : 0;
      const point = mix(sideNest(d), cellCenter(d), at);
      // Underbody modules approach on a low jig. The last part of the stroke raises them to the body.
      if (kit === 'marriage' || kit === 'battery') point[1] -= 0.35 * (1 - ease(phase(at, 0.68, 1)));
      else if (kit === 'glass' || kit === 'doors' || kit === 'cockpit' || kit === 'seats') {
        const lift = ease(phase(progress, 0.04, 0.24)) - ease(phase(progress, 0.69, 0.88));
        point[1] += (kit === 'doors' ? 1.52 : 0.8) * (active ? lift : 0);
      }
      if (kit === 'wheels' && active)
        point[1] += 0.83 * ease(phase(progress, 0.62, 0.85)) * (1 - ease(phase(progress, 0.86, 1)));
      add(u.sideKit, point, yaw, active ? part!.id : undefined, kit);
      const carrier = sideNest(d);
      carrier[1] -= active ? 1.45 * ease(phase(progress, 0.66, 0.93)) : 0;
      out.parts.get(u.sideKit.id)!.kitCarrier = { point: carrier, yaw };
    }
    if (!part) continue;
    let point = cellCenter(d),
      heading = role === 'turn' ? turnAt(d, 0.5).yaw : yaw;
    if (role === 'repair') heading = (d.yaw - 90) * degrees;
    if (role === 'body' || role === 'kitSource') {
      const loc = onCell(d, -d.width * 0.48, 0);
      point = mix(loc, point, ease(phase(progress, 0, 0.65)));
    }
    if (role === 'dispatch') point = mix(point, onCell(d, 0.49 * d.width), ease(phase(progress, 0.15, 1)));
    if (u.move) {
      const to = byId.get(u.move.to)!;
      const t = u.move.progress;
      const end = u.move.side ? sideNest(to) : cellCenter(to);
      if (to.vehicleRole === 'turn') {
        if (t < 0.32) point = mix(cellCenter(d), turnAt(to, 0).point, t / 0.32);
        else {
          const curve = turnAt(to, (0.5 * (t - 0.32)) / 0.68);
          point = curve.point;
          heading = curve.yaw;
        }
      } else if (role === 'turn') {
        if (t < 0.68) {
          const curve = turnAt(d, 0.5 + (0.5 * t) / 0.68);
          point = curve.point;
          heading = curve.yaw;
        } else {
          point = mix(turnAt(d, 1).point, end, (t - 0.68) / 0.32);
          heading = courseYaw(to);
        }
      } else {
        point = mix(cellCenter(d), end, t);
        if (!(role === 'repair' || to.vehicleRole === 'repair')) heading = angle(yaw, courseYaw(to), t);
        else heading = (role === 'repair' ? to.yaw : d.yaw) * degrees;
      }
    }
    const carrierPoint: XYZ = [...point];
    if (part.kit && (part.kit === 'marriage' || part.kit === 'battery')) point[1] -= 0.35;
    if (part.car) {
      if (role === 'wheels' && u.sideKit && !u.done) {
        point[1] += wheelLiftHeight(progress) * d.scale;
      }
      add(part, point, heading, part.id, 'body');
      for (const k of kitNames) {
        const id = part.car.serials[k];
        if (id)
          out.parts.set(id, {
            id,
            owner: d.id,
            point: [...point],
            yaw: heading,
            carId: part.id,
            vehicleShape: k,
          });
      }
    } else if (part.kit) {
      add(part, point, heading, undefined, part.kit);
      out.parts.get(part.id)!.kitCarrier = { point: carrierPoint, yaw: heading };
    }
    if (isFeeder(d) || isKit(role)) station.processPayload = !!part && !u.move && !u.done;
  }
  return out;
}
export function vehicleScene(p: Project, after: Snapshot, before: Snapshot, alpha: number) {
  const next = positions(p, after);
  if (after === before || alpha >= 1) return next;
  const old = positions(p, before);
  if (alpha <= 0) return old;
  const parts = new Map<number, VisiblePart>();
  for (const [id, a] of old.parts) {
    const b = next.parts.get(id);
    if (b)
      parts.set(id, {
        ...a,
        point: mix(a.point, b.point, alpha),
        yaw: angle(a.yaw!, b.yaw!, alpha),
        ...(a.kitCarrier && b.kitCarrier
          ? {
              kitCarrier: {
                point: mix(a.kitCarrier.point, b.kitCarrier.point, alpha),
                yaw: angle(a.kitCarrier.yaw, b.kitCarrier.yaw, alpha),
              },
            }
          : {}),
      });
    else parts.set(id, a);
  }
  for (const [key, a] of Object.entries(old.stations)) {
    const b = next.stations[key];
    if (b && before.units[key].active?.id === after.units[key].active?.id)
      a.progress = lerp(a.progress, b.progress, alpha);
  }
  return { ...old, parts };
}
