import { atArm, cellPose, keyOfPlan, selectedPlan, tip } from './armMotion';
import { loadPosition } from './carrier';
import type { Part, Snapshot, Unit } from './engine';
import {
  carrierRadius,
  carrierSeat,
  clamp01,
  conveyorPoint,
  distance,
  partHalfHeight,
  partRadius,
  raised,
  ringGripHeight,
  stationPoint,
  support,
  type XYZ,
} from './geometry';
import { edgeKey, heightTolerance, horizontalTolerance, type Layout } from './layout';
import type { Device } from './project';
import { feedCycle, feedDimensions, feedLocal, feedMode, feedWorld } from './sourceFeed';

// Free space between the outside rims, measured on the floor plane. Loads stay upright on a slope.
const accumulationClearance = 0.12;
const loadRadius = (part: Part) => (part.tray ? carrierRadius : partRadius);
export const planarDistance = (a: XYZ, b: XYZ) => Math.hypot(a[0] - b[0], a[2] - b[2]);
export const unitProgress = (u: Unit) => (u.active ? clamp01(1 - u.remaining / u.duration) : 0);

export function beltPoint(d: Device, part: Part, f: number, layout: Layout) {
  return conveyorPoint(d, f, layout.workStops[d.id], layout.beltDistances[d.id], part.entry);
}
export function handoffPoint(d: Device, layout: Layout, exit: XYZ) {
  const stop = layout.workStops[d.id]?.outlet;
  return stop === undefined ? exit : support(d, stop);
}
export function materialPoint(d: Device, u: Unit, part: Part, f: number, layout: Layout): XYZ {
  if (d.kind === 'conveyor') return beltPoint(d, part, part.belt ?? 0, layout);
  if (d.kind === 'agv') return loadPosition(d, layout.routes[d.id], f, part.entry, u.exit);
  if (d.kind === 'robot' && u.job) {
    const plan = selectedPlan(layout.plans[keyOfPlan(d.id, u.job.from, u.job.to)], u.job.variant);
    if (plan) {
      const tcp = tip(d, atArm(plan, u.job.elapsed).joints);
      if (!plan.cell) return tcp;
      const pose = cellPose(plan, u.job.elapsed);
      if (pose.atNest) return plan.cell.pivot;
      if (pose.atDock) return raised(plan.cell.dock, part.parkedAt ? carrierSeat : 0);
      return pose.carrier ? tcp : raised(tcp, -ringGripHeight);
    }
  }
  return stationPoint(d, f, part.entry, layout.workStops[d.id]);
}
// A newly issued blank and its carrier travel separately until the blank is seated.
// The port sensor follows the carrier on the rollers, or the blank on a pallet-free line.
function transportCenter(d: Device, u: Unit, part: Part, f: number, layout: Layout): XYZ {
  if (d.kind === 'source' && feedMode(part) !== 'pass') {
    const outlet = feedLocal(d, support(d, layout.workStops[d.id]?.outlet ?? 1))[0];
    const path = feedCycle(
      feedDimensions(d),
      feedMode(part),
      f,
      !!part.tray,
      outlet,
      part.entry && feedLocal(d, part.entry),
    );
    const point = feedWorld(d, part.tray ? path.tray : path.blank);
    if (part.tray) point[1] += partHalfHeight;
    return point;
  }
  return materialPoint(d, u, part, f, layout);
}

// Furthest allowable belt position upstream of a load or a reserved handoff. A negative
// result means that even the receiving point lies inside the exclusion distance.
export function beltLimit(
  d: Device,
  layout: Layout,
  entry: XYZ | undefined,
  cap: number,
  point: XYZ,
  pitch: number,
) {
  const stops = layout.workStops[d.id],
    distances = layout.beltDistances[d.id];
  const start = support(d, stops?.inlet ?? 0);
  if (d.section !== '转弯' && (!entry || distance(entry, start) < 1e-8)) {
    const end = support(d, stops?.outlet ?? 1),
      length = planarDistance(start, end);
    const dx = (end[0] - start[0]) / length,
      dz = (end[2] - start[2]) / length;
    const x = point[0] - start[0],
      z = point[2] - start[2];
    const along = dx * x + dz * z,
      across = dx * z - dz * x;
    if (Math.abs(across) >= pitch) return cap;
    const half = Math.sqrt(Math.max(0, pitch * pitch - across * across));
    if (along + half < 0) return cap;
    return Math.min(cap, (along - half) / length);
  }
  const clearance = (f: number) =>
    planarDistance(conveyorPoint(d, f, stops, distances, entry), point) - pitch;
  if (clearance(0) < -1e-9) return -1;
  if (clearance(cap) >= 0) return cap;
  let lo = 0,
    hi = cap;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (clearance(mid) >= 0) lo = mid;
    else hi = mid;
  }
  return lo;
}
export function followBelt(
  d: Device,
  layout: Layout,
  head: Part,
  headF: number,
  part: Part,
  entry = part.entry,
) {
  const pitch = loadRadius(head) + loadRadius(part) + accumulationClearance;
  return beltLimit(d, layout, entry, headF, beltPoint(d, head, headF, layout), pitch);
}

interface Port {
  source: Device;
  exit: XYZ;
  target: Device;
  offset: number;
}
interface Occupant {
  port: Port;
  center: XYZ;
  radius: number;
}
export interface StopZone {
  point: XYZ;
  pitch: number;
  target: string;
}
const sensorReach = 2 * carrierRadius + accumulationClearance;

// Sense the shared space at the beginning of the tick. Both device update orders and
// all render frames in that interval then see the same protected receiving berth.
export class TransferZones {
  private readonly watched = new Map<Device, Port[]>();
  private readonly occupied = new Map<string, Occupant[]>();
  constructor(
    private readonly layout: Layout,
    outputs: Map<string, Device[]>,
    devices: Device[],
  ) {
    const outgoing = new Map<Device, Port[]>();
    for (const source of devices)
      for (const target of outputs.get(source.id) ?? []) {
        const edge = layout.edges[edgeKey(source.id, target.id)];
        if (!edge) continue;
        const exit = handoffPoint(source, layout, edge.exit);
        const ports = outgoing.get(source) ?? [];
        ports.push({
          source,
          target,
          exit,
          offset: planarDistance(edge.entry, exit),
        });
        outgoing.set(source, ports);
      }
    // A short buffer can be empty while the load on the far side still covers its entrance.
    for (const ports of outgoing.values())
      for (const port of ports) {
        const sensors = new Set([port.target]);
        for (const sensor of sensors) {
          const watched = this.watched.get(sensor) ?? [];
          watched.push(port);
          this.watched.set(sensor, watched);
          if (sensor.kind !== 'conveyor') continue;
          for (const next of outgoing.get(sensor) ?? []) {
            if (
              next.target !== port.source &&
              planarDistance(next.exit, port.exit) <= sensorReach + 2 * horizontalTolerance
            )
              sensors.add(next.target);
          }
        }
      }
  }
  sample(s: Snapshot) {
    this.occupied.clear();
    for (const [sensor, ports] of this.watched) {
      const unit = s.units[sensor.id];
      const item = unit.queue.at(-1) ?? unit.active;
      if (!item) continue;
      const center = transportCenter(
        sensor,
        unit,
        item,
        unit.active === item ? unitProgress(unit) : 0,
        this.layout,
      );
      const radius = loadRadius(item);
      for (const port of ports) {
        if (
          Math.abs(center[1] - port.exit[1]) > 2 * partHalfHeight + carrierSeat + heightTolerance ||
          planarDistance(center, port.exit) > sensorReach + port.offset
        )
          continue;
        const nearby = this.occupied.get(port.source.id) ?? [];
        nearby.push({ port, center, radius });
        this.occupied.set(port.source.id, nearby);
      }
    }
  }
  forLoad(d: Device, part: Part): StopZone[] {
    const zones: StopZone[] = [];
    for (const { port, center, radius } of this.occupied.get(d.id) ?? []) {
      const pitch = loadRadius(part) + radius + accumulationClearance;
      const separation = planarDistance(center, port.exit);
      if (separation < pitch + port.offset - 1e-8) {
        zones.push({ point: port.exit, pitch: pitch + port.offset, target: port.target.id });
        // This also protects an offset dock whose receiving load briefly projects upstream.
        if (separation > 1e-8) zones.push({ point: center, pitch, target: port.target.id });
      }
    }
    return zones;
  }
}

export function limitDischarge(
  d: Device,
  layout: Layout,
  u: Unit,
  part: Part,
  start: number,
  next: number,
  zones: StopZone[],
) {
  if (!zones.length || (d.kind === 'source' && part.id < 0)) return next;
  const center = (f: number) => transportCenter(d, u, part, f, layout);
  const p = center(start);
  for (const zone of zones) {
    const a = planarDistance(p, zone.point),
      b = planarDistance(center(next), zone.point);
    if (b >= zone.pitch - 1e-9 || b >= a - 1e-9) continue;
    if (a <= zone.pitch + 1e-8) return start;
    let lo = start,
      hi = next;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (planarDistance(center(mid), zone.point) >= zone.pitch) lo = mid;
      else hi = mid;
    }
    next = lo;
  }
  return next;
}
