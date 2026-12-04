import type { Device, Kind } from './project';
import type { XYZ } from './geometry';

export const kits = {
  harness: ['低压线束', 1],
  cockpit: ['仪表台总成', 1],
  glass: ['前后风挡', 2],
  marriage: ['电驱与前后桥总成', 1],
  battery: ['动力电池包', 1],
  seats: ['座椅组', 1],
  doors: ['车门', 4],
  wheels: ['车轮', 4],
} as const;
export type Kit = keyof typeof kits;
export const kitNames = Object.keys(kits) as Kit[];
export const mainStages = [
  'body',
  'harness',
  'cockpit',
  'glass',
  'marriage',
  'battery',
  'seats',
  'doors',
  'wheels',
  'electrical',
  'alignment',
  'water',
  'audit',
  'dispatch',
] as const;
export type Stage = (typeof mainStages)[number];
export type VehicleRole = Stage | 'turn' | 'repair' | 'kitSource' | 'kitLane';
export const stageNames: Record<VehicleRole, string> = {
  body: '涂装车身上线',
  harness: '铺设线束',
  cockpit: '仪表台装配',
  glass: '风挡粘接',
  marriage: '车身与电驱底盘合装',
  battery: '动力电池举升紧固',
  seats: '座椅装配',
  doors: '车门合装',
  wheels: '四轮紧固',
  electrical: '电气下线检测',
  alignment: '四轮定位与制动检测',
  water: '淋雨密封检测',
  audit: '整车终检',
  dispatch: '整车交付',
  turn: '滑橇回转输送段',
  repair: '离线返修位',
  kitSource: '配套备料',
  kitLane: '顺序供料',
};
export const isKit = (v: unknown): v is Kit => typeof v === 'string' && Object.hasOwn(kits, v);
export const isFeeder = (d: Device) => d.vehicleRole === 'kitSource' || d.vehicleRole === 'kitLane';
export function roleKind(r: VehicleRole): Kind {
  if (r === 'body' || r === 'kitSource') return 'source';
  if (r === 'kitLane' || r === 'turn') return 'conveyor';
  if (r === 'dispatch') return 'sink';
  if (['electrical', 'alignment', 'water', 'audit'].includes(r)) return 'inspection';
  return 'assembly';
}
export const vin = (id: number) => 'EV-' + String(id).padStart(5, '0');
export interface Car {
  step: number;
  serials: Partial<Record<Kit, number>>;
  repairs: number;
  defect?: 'repair' | 'isolate';
}
export interface Receipt {
  id: number;
  order: string;
  at: number;
  repairs: number;
  serials: Partial<Record<Kit, number>>;
  outcome: '放行' | '隔离';
}
export interface VehicleLedger {
  issued: Record<Kit, number>;
  fitted: Record<Kit, number>;
  starved: Record<Kit, number>;
  serial: number;
  receipts: Receipt[];
}
export const emptyKits = () => Object.fromEntries(kitNames.map((k) => [k, 0])) as Record<Kit, number>;
export const emptyLedger = (): VehicleLedger => ({
  issued: emptyKits(),
  fitted: emptyKits(),
  starved: emptyKits(),
  serial: 0,
  receipts: [],
});
export const kitIdBase = 0x800000;
export const degrees = Math.PI / 180;
export const coveredEnd = 2.55;
export function wheelLiftHeight(t: number) {
  const smooth = (a: number, b: number) => {
    const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  return 0.83 * (smooth(0.015, 0.15) - smooth(0.86, 1));
}
export const courseYaw = (d: Device) => (d.yaw + (isFeeder(d) ? 90 : 0)) * degrees;
export function onCell(d: Device, x = 0, z = 0, y = 0.52): XYZ {
  const r = d.yaw * degrees,
    c = Math.cos(r),
    s = Math.sin(r);
  return [d.x + (c * x + s * z) * d.scale, y * d.scale, d.z + (-s * x + c * z) * d.scale];
}
// A semicircular skid conveyor connects the two longitudinal production aisles.
export function turnAt(d: Device, t: number) {
  const a = Math.PI * t,
    r = (d.depth * 5) / 14;
  return { point: onCell(d, -d.width / 2 + r * Math.sin(a), -r * Math.cos(a)), yaw: d.yaw * degrees - a };
}
export const cellCenter = (d: Device) => (d.vehicleRole === 'turn' ? turnAt(d, 0.5).point : onCell(d));
export const sideNest = (d: Device) => onCell(d, 0, -d.depth * 0.4);
export function vehicleDock(d: Device, output: boolean, other?: Device): XYZ {
  if (d.vehicleRole === 'turn') return turnAt(d, output ? 1 : 0).point;
  if (d.vehicleRole === 'repair') return onCell(d, -d.width / 2);
  if (
    other &&
    ((isKit(d.vehicleRole) && isFeeder(other)) ||
      (d.vehicleRole === 'audit' && other.vehicleRole === 'repair'))
  )
    return onCell(d, 0, -d.depth / 2);
  return onCell(d, ((output ? 1 : -1) * d.width) / 2);
}
export function vehicleConnection(a: Device, b: Device): boolean {
  const from = a.vehicleRole,
    to = b.vehicleRole;
  if (!from || !to) return false;
  if (isFeeder(a))
    return from === 'kitSource' ? to === 'kitLane' && a.vehicleKit === b.vehicleKit : to === a.vehicleKit;
  if (from === 'repair') return to === 'audit';
  if (from === 'audit' && to === 'repair') return true;
  if (isFeeder(b) || to === 'body' || from === 'dispatch' || to === 'repair') return false;
  if (from === 'turn' || to === 'turn') return true;
  return mainStages.indexOf(to as Stage) === mainStages.indexOf(from as Stage) + 1;
}
export function dockDirection(d: Device, output: boolean, other: Device) {
  const side =
    (isKit(d.vehicleRole) && isFeeder(other)) ||
    (d.vehicleRole === 'audit' && other.vehicleRole === 'repair');
  const dx = side ? 0 : d.vehicleRole === 'turn' || d.vehicleRole === 'repair' ? -1 : output ? 1 : -1,
    dz = side ? -1 : 0;
  const a = d.yaw * degrees;
  return [Math.cos(a) * dx + Math.sin(a) * dz, -Math.sin(a) * dx + Math.cos(a) * dz];
}
