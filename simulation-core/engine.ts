import {
  copy,
  orderTotal,
  productive,
  rng,
  scheduledOrders,
  transportLinks,
  validateSortDestinations,
  validateDrawings,
  type Circuit,
  type Device,
  type OrderPlan,
  type Project,
  type Point,
  type WorkOrder,
} from './project';
import { atDistance, length, carrierBox } from './route';
import { ProductionRoutes } from './productionRoutes';
import { compileLayout, edgeKey, type Layout } from './layout';
import { transferStroke } from './transferTable';
import { upgradeTransferProject } from './upgradeTransferProject';
import {
  gaugeSpacer,
  grindSpacer,
  isDrawing,
  mm,
  spacerDrawings,
  type Drawing,
  type Reading,
  type Spacer,
} from './spacers';
import {
  assemblyObstruction,
  clamp01,
  cncGuardObstruction,
  cncCycle,
  conveyorFits,
  distance,
  overlap,
  support,
  type XYZ,
} from './geometry';
import { carrierPosition, loadEnd, unloadStart } from './carrier';
import { feedDimensions, feedLocal, feedMode, feedSeconds } from './sourceFeed';
import {
  beltLimit,
  followBelt,
  handoffPoint,
  limitDischarge,
  planarDistance,
  TransferZones,
  unitProgress,
} from './materialFlow';
import type { DispatchState } from './dispatch';
import { stationRate, type StationRates } from './stationRates';
import { emptyLedger, type Car, type Kit, type VehicleLedger } from './vehicle';
import { VehicleLine } from './vehicleLine';
export type Action = [number, number, number]; // release interval, spindle speed, transport speed in [0, 1]
export type Mode = 'idle' | 'busy' | 'blocked' | 'fault' | 'charging';
export const statusName: Record<Mode, string> = {
  idle: '待机',
  busy: '运行',
  blocked: '堵塞',
  fault: '故障',
  charging: '充电',
};
export interface Part {
  car?: Car;
  kit?: Kit;
  spacer?: Spacer;
  id: number;
  born: number;
  entry?: XYZ;
  belt?: number;
  entered: number;
  order?: string;
  tray?: number;
  finishMachined?: boolean;
  frontMachined?: boolean;
  transferTo?: string;
  nextStops?: string[];
  reworkStation?: string;
  reworkPasses?: number;
  reworkByInspection?: Record<string, number>;
}
export interface Unit {
  sideKit?: Part;
  done?: boolean;
  move?: { to: string; progress: number; duration: number; side: boolean };
  returnCar?: number;
  toolDrawing?: Drawing;
  setup?: { drawing: Drawing; left: number; total: number };
  setupTicks?: number;
  setups?: number;
  rejectLeft?: number;
  isolated?: number;
  mode: Mode;
  queue: Part[];
  active: Part | null;
  remaining: number;
  duration: number;
  repair: number;
  busy: number;
  down: number;
  wait: number;
  stillLoads?: number;
  pileSeconds?: number;
  completed: number;
  sorted?: Record<string, number>;
  sortWaitSeconds?: number;
  readySince?: number;
  feedTravel?: number;
  reason?: string;
  exit?: XYZ;
  inspected?: number;
  nextInspection?: 'rework' | 'scrap';
  stopped?: boolean;
  returnLeft?: number;
  returnTotal?: number;
  charge: number;
  trip: number;
  position: Point;
}
export interface Event {
  t: number;
  id: string;
  type: 'process' | 'warning' | 'system';
  message: string;
}
export interface Snapshot {
  vehicleLine?: VehicleLedger;
  readings?: Reading[];
  t: number;
  rng: number;
  created: number;
  good: number;
  scrap: number;
  energy: number;
  faults: number;
  waiting: number;
  nextRelease: Record<string, number>;
  issued?: Record<string, number>;
  rejected?: Record<string, number>;
  delivered?: Record<string, number>;
  trayPools?: Record<string, number[]>;
  reworks?: number;
  deliveredAt?: number;
  dispatch?: DispatchState;
  units: Record<string, Unit>;
  events: Event[];
  lastGood: number;
  lastEnergy: number;
  lastScrap: number;
  action: Action;
}
export function orderCounts(plan: OrderPlan, s: Snapshot | null, id: string) {
  const legacy = !plan.orders?.length && id === scheduledOrders(plan)[0].id;
  const key = 'order-' + id;
  const issued = (legacy ? s?.created : s?.issued?.[key]) ?? 0,
    good = (legacy ? s?.good : s?.delivered?.[key]) ?? 0,
    scrap = (legacy ? s?.scrap : s?.rejected?.[key]) ?? 0;
  return { issued, good, scrap, wip: issued - good - scrap };
}
export function validateOrderChange(plan: OrderPlan, s: Snapshot | null, orders: WorkOrder[]) {
  const total = orderTotal(orders);
  const targets = new Map(orders.map((o) => [o.id, o.quantity]));
  for (const o of scheduledOrders(plan)) {
    const { issued, good, wip } = orderCounts(plan, s, o.id);
    if (!issued) continue;
    if (orders.find((next) => next.id === o.id)?.drawing !== o.drawing)
      throw Error(o.id + ' 已投料，更换图号须另开工单');
    const target = targets.get(o.id);
    if (target === undefined) throw Error(o.id + ' 已有投料记录，请保留原工单号');
    if (target < good + wip)
      throw Error(o.id + ' 已交付 ' + good + ' 件、在制 ' + wip + ' 件，目标至少为 ' + (good + wip) + ' 件');
  }
  return total;
}
export const defaultAction: Action = [0.5, 0.5, 0.5];
export const WINDOW = 12;
export const fields = [
  'WIP',
  'sourceQueue',
  'conveyorQueue',
  'cncQueue',
  'robotQueue',
  'inspectionQueue',
  'agvQueue',
  'storeQueue',
  'good12s',
  'kWh12s',
  'reject12s',
  'blocked',
  'faulted',
  'progress',
  'battery',
  'feedCycle',
  'cncCycle',
  'machines',
  'utilization',
  'agvX',
  'agvZ',
  'meanQueueAge',
] as const;
export const loopFields = [...fields, 'freePallets', 'returnPallets', 'reworkWip', 'outstanding'] as const;
export const reward = (o: number[]) => o[8] - 2.4 * o[9] - 0.028 * o[0] - 0.25 * o[10];
export class Factory {
  readonly vehicleLine?: VehicleLine;
  readonly p: Project;
  readonly nodes: Device[];
  readonly outputs = new Map<string, Device[]>();
  readonly layout: Layout;
  private readonly byId = new Map<string, Device>();
  private readonly normalEdges: Set<string>;
  private readonly trayHome = new Map<number, string>();
  private readonly returnRoutes = new Map<string, string[]>();
  private readonly reworkRoutes = new Map<string, Extract<Circuit, { kind: 'rework' }>>();
  private readonly narrowBelts = new Set<string>();
  private readonly tableFeeders = new Set<string>();
  private readonly transferZones: TransferZones;
  private readonly carriers: Device[];
  private readonly belts: Device[];
  private readonly minDriveTime = new Map<string, number>();
  private roadThisTick: ReturnType<typeof carrierBox>[] = [];
  readonly productionRoutes: ProductionRoutes;
  state: Snapshot;
  constructor(project: Project, snapshot?: Snapshot, layout?: Layout) {
    this.p = copy(project);
    if (upgradeTransferProject(this.p)) layout = undefined;
    this.nodes = this.p.devices.filter(productive);
    this.layout = layout ?? compileLayout(this.p);
    if (this.p.product === 'ev-assembly') this.vehicleLine = new VehicleLine(this.p, this.layout);
    this.productionRoutes = new ProductionRoutes(this.p, this.layout);
    this.carriers = this.nodes.filter((d) => d.kind === 'agv');
    this.belts = this.nodes.filter((d) => d.kind === 'conveyor');
    this.normalEdges = new Set(this.p.links.map(([a, b]) => edgeKey(a, b)));
    const links = transportLinks(this.p);
    const tables = new Set(this.nodes.filter((d) => d.kind === 'transfer').map((d) => d.id));
    for (const [from, to] of links) if (tables.has(to)) this.tableFeeders.add(from);
    for (const c of this.p.circuits ?? []) {
      if (c.kind === 'pallet') this.returnRoutes.set(edgeKey(c.stops[0], c.stops.at(-1)!), c.stops.slice(1));
      else this.reworkRoutes.set(c.stops[0], c);
    }
    const units: Record<string, Unit> = {};
    for (const d of this.nodes) {
      units[d.id] = {
        ...(d.spacerOperation === 'grind' ? { toolDrawing: 'GS-350' as const } : {}),
        mode: 'idle',
        queue: [],
        active: null,
        remaining: 0,
        duration: 1,
        repair: 0,
        busy: 0,
        down: 0,
        wait: 0,
        completed: 0,
        charge: 100,
        trip: 0,
        position: [d.x, d.z],
      };
      this.outputs.set(
        d.id,
        links
          .filter((l) => l[0] === d.id)
          .map((l) => this.nodes.find((o) => o.id === l[1]))
          .filter((x): x is Device => !!x),
      );
      this.byId.set(d.id, d);
      if (d.kind === 'cnc')
        this.minDriveTime.set(d.id, Math.max(8, Math.ceil((6 * d.depth * d.scale) / 2.25)));
      if (d.kind === 'conveyor')
        this.minDriveTime.set(d.id, Math.max(2, Math.ceil(this.layout.beltDistances[d.id].at(-1)! / 2)));
      if (d.kind === 'agv')
        this.minDriveTime.set(
          d.id,
          Math.max(2, length(this.layout.routes[d.id]) / (1.35 * (unloadStart - loadEnd))),
        );
      if (d.kind === 'conveyor' && !conveyorFits(d, true)) this.narrowBelts.add(d.id);
    }
    this.transferZones = new TransferZones(this.layout, this.outputs, this.nodes);
    this.state = {
      t: 0,
      rng: this.p.seed,
      created: 0,
      good: 0,
      scrap: 0,
      energy: 0,
      faults: 0,
      waiting: 0,
      nextRelease: {},
      units,
      events: [],
      lastGood: 0,
      lastScrap: 0,
      lastEnergy: 0,
      action: [...defaultAction],
      ...(this.vehicleLine ? { vehicleLine: emptyLedger() } : {}),
      ...(this.p.autoDispatch ? { dispatch: { enabled: true } } : {}),
    };
    for (const d of this.nodes.filter((d) => d.palletCount).sort((a, b) => a.id.localeCompare(b.id))) {
      const pools = (this.state.trayPools ??= {});
      pools[d.id] = Array.from({ length: d.palletCount! }, () => {
        const id = this.trayHome.size + 1;
        this.trayHome.set(id, d.id);
        return id;
      });
    }
    if (snapshot) this.set_state(snapshot);
    else this.log('SYSTEM', 'system', '生产线就绪');
  }
  reset() {
    this.state = new Factory(this.p).state;
    return this.observe();
  }
  get_state() {
    return copy(this.state);
  }
  set_state(s: Snapshot) {
    if (!s || Object.keys(s.units).length !== this.nodes.length || this.nodes.some((d) => !s.units[d.id]))
      throw Error('快照与产线拓扑不匹配');
    const prior = this.state;
    this.state = copy(s);
    try {
      const drawings =
        this.p.product === 'gearbox-spacer' ? new Map(this.p.orders?.map((o) => [o.id, o.drawing])) : null;
      for (const d of this.nodes) {
        const u = this.state.units[d.id];
        if (drawings) {
          for (const part of u.active ? [u.active, ...u.queue] : u.queue) {
            const piece = part.spacer;
            if (part.id < 0 && !piece) continue;
            if (
              part.id <= 0 ||
              !piece ||
              !isDrawing(piece.drawing) ||
              !part.order ||
              drawings.get(part.order) !== piece.drawing ||
              !Number.isInteger(piece.thickness) ||
              piece.thickness <= 0 ||
              piece.thickness > 4000
            )
              throw Error('快照中的隔圈与工单图号或毛坯尺寸不符 ' + d.id);
          }
          if (
            d.spacerOperation === 'grind' &&
            (!isDrawing(u.toolDrawing) ||
              (u.setup &&
                (!isDrawing(u.setup.drawing) ||
                  u.setup.drawing === u.toolDrawing ||
                  u.setup.drawing !== u.queue[0]?.spacer?.drawing ||
                  !!u.active ||
                  !Number.isInteger(u.setup.left) ||
                  u.setup.left < 1 ||
                  u.setup.left > u.setup.total ||
                  u.setup.total !== (d.setupSeconds ?? 36))))
          )
            throw Error('快照中的精磨换型状态无效 ' + d.id);
          if (
            u.rejectLeft !== undefined &&
            (!Number.isInteger(u.rejectLeft) ||
              u.rejectLeft < 0 ||
              u.rejectLeft > 4 ||
              (u.rejectLeft > 0 && (d.spacerOperation !== 'gauge' || u.active?.spacer?.result !== '隔离')))
          )
            throw Error('快照中的测厚隔离行程无效 ' + d.id);
        }
        if (d.kind !== 'transfer' || !u.active) continue;
        const target = u.active.transferTo;
        const edge = target && this.layout.edges[edgeKey(d.id, target)];
        if (
          !edge ||
          !u.exit ||
          !u.active.entry ||
          !u.active.entry.every(Number.isFinite) ||
          u.active.entry.length !== 3 ||
          u.exit.length !== 3 ||
          !edge.exit.every((v, i) => v === u.exit![i])
        )
          throw Error('移载行程与工位出口不符 ' + d.id);
      }
      this.restoreOrderCounts();
      this.restoreReworkCounts();
      this.check();
    } catch (e) {
      this.state = prior;
      throw e;
    }
  }
  private restoreOrderCounts() {
    const s = this.state,
      orders = this.p.orders;
    if (!orders?.length || s.delivered || s.rejected || !(s.good + s.scrap)) return;
    // Earlier snapshots kept the issue ledger and the last 120 events, but no completion ledger.
    const completed: Record<string, number> = { ...s.issued };
    for (const u of Object.values(s.units))
      for (const part of u.active ? [...u.queue, u.active] : u.queue)
        if (part.id > 0 && part.order) completed['order-' + part.order]--;
    const accepted: Record<string, number> = {},
      rejected: Record<string, number> = {};
    const issuedTo = new Map<number, string>();
    for (const e of s.events) {
      const issue = /^投料 #(\d+) · (.+)$/.exec(e.message);
      if (issue) issuedTo.set(Number(issue[1]), 'order-' + issue[2]);
      const good = /^成品入账 #\d+ · (.+)$/.exec(e.message);
      const bad = /^质检剔除 #(\d+)$/.exec(e.message);
      const key = good ? 'order-' + good[1] : bad ? issuedTo.get(Number(bad[1])) : undefined;
      if (key) {
        const tally = good ? accepted : rejected;
        tally[key] = (tally[key] ?? 0) + 1;
        completed[key]--;
      }
    }
    let remainingGood = s.good - Object.values(accepted).reduce((n, v) => n + v, 0);
    const unknown = Object.entries(completed).filter(([, v]) => v > 0);
    const remaining = unknown.reduce((n, [, v]) => n + v, 0);
    if (remainingGood > 0 && remainingGood < remaining && unknown.length > 1)
      throw Error('旧快照缺少逐单质检记录，请从原工程重新运行以恢复工单账目');
    for (const [key, n] of unknown) {
      const good = Math.min(n, remainingGood);
      accepted[key] = (accepted[key] ?? 0) + good;
      rejected[key] = (rejected[key] ?? 0) + n - good;
      remainingGood -= good;
    }
    s.delivered = accepted;
    s.rejected = rejected;
  }
  private restoreReworkCounts() {
    if (!this.state.reworks) return;
    const legacy = new Map<number, { part: Part; returningTo?: string }>();
    const [only] = this.reworkRoutes.keys();
    for (const [id, u] of Object.entries(this.state.units)) {
      for (const part of u.active ? [...u.queue, u.active] : u.queue) {
        if (!part.reworkPasses || part.reworkByInspection) continue;
        if (this.reworkRoutes.size === 1)
          part.reworkByInspection = { ['inspection-' + only]: part.reworkPasses };
        else {
          part.reworkByInspection = {};
          const returningTo = part.reworkStation ? (part.nextStops?.at(-1) ?? id) : undefined;
          legacy.set(part.id, { part, returningTo });
        }
      }
    }
    if (!legacy.size) return;
    for (const e of this.state.events) {
      const match = /^工件 #(\d+) 待返修 → /.exec(e.message);
      const part = match && legacy.get(Number(match[1]))?.part;
      if (!part || !this.reworkRoutes.has(e.id)) continue;
      const counts = part.reworkByInspection!,
        key = 'inspection-' + e.id;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    for (const { part, returningTo } of legacy.values()) {
      const counts = part.reworkByInspection!;
      if (returningTo && this.reworkRoutes.has(returningTo) && !Object.keys(counts).length)
        counts['inspection-' + returningTo] = 1;
    }
  }
  private uniform() {
    this.state.rng = rng(this.state.rng);
    return this.state.rng / 4294967296;
  }
  private log(id: string, type: Event['type'], message: string) {
    const e = this.state.events;
    e.push({ t: this.state.t, id, type, message });
    if (e.length > 120) e.shift();
  }
  reviseOrders(orders: WorkOrder[], firstIssue = false) {
    const s = this.state;
    const total = validateOrderChange(this.p, s, orders);
    validateSortDestinations(this.p, orders);
    validateDrawings(this.p, orders);
    const before = scheduledOrders(this.p);
    if (!firstIssue && this.p.orders?.length && JSON.stringify(before) === JSON.stringify(orders)) return;
    if (!this.p.orders?.length && s.created) {
      // Older single-order projects did not label their products or maintain per-order ledgers.
      const id = before[0].id,
        key = 'order-' + id;
      s.issued = { [key]: s.created };
      s.delivered = { [key]: s.good };
      s.rejected = { [key]: s.scrap };
      for (const u of Object.values(s.units))
        for (const part of u.active ? [...u.queue, u.active] : u.queue) if (part.id > 0) part.order = id;
    }
    this.p.order = total;
    this.p.orders = copy(orders);
    if (total > s.good) delete s.deliveredAt;
    else s.deliveredAt ??= s.t;
    if (firstIssue || JSON.stringify(before) !== JSON.stringify(orders)) {
      if (s.dispatch) delete s.dispatch.current;
      const removed = before.filter((o) => !orders.some((n) => n.id === o.id));
      if (!firstIssue) for (const o of removed) this.log(o.id, 'system', '撤下未投料工单');
      for (const o of orders) {
        const old = before.find((n) => n.id === o.id);
        if (!firstIssue && old && JSON.stringify(old) === JSON.stringify(o)) continue;
        this.log(
          o.id,
          'system',
          (firstIssue || !old ? '下达工单' : '调整工单') +
            ' · ' +
            o.quantity +
            ' 件 · 优先级 ' +
            o.priority +
            ' · ' +
            o.release +
            ' 秒可投料 · ' +
            o.due +
            ' 秒交付',
        );
      }
    }
  }
  setStopped(id: string, stopped: boolean) {
    const u = this.state.units[id];
    if (!u || !!u.stopped === stopped) return;
    u.stopped = stopped;
    u.mode = stopped || u.repair ? 'fault' : u.active || u.returnLeft ? 'busy' : 'idle';
    this.log(id, 'system', stopped ? '人工停机，等待恢复' : '已解除人工停机');
  }
  inspectNext(id: string, outcome: 'scrap' | 'rework') {
    if (outcome !== 'scrap' && outcome !== 'rework') throw Error('未知的质检处置');
    if (this.byId.get(id)?.kind !== 'inspection') throw Error('请选择质检站');
    if (outcome === 'rework' && !this.reworkRoutes.has(id) && this.byId.get(id)?.vehicleRole !== 'audit')
      throw Error('请先配置返修回路');
    if (this.vehicleLine && this.byId.get(id)?.vehicleRole !== 'audit') throw Error('请选择整车终检工位');
    this.state.units[id].nextInspection = outcome;
    this.log(id, 'system', outcome === 'scrap' ? '下一次质检指定报废' : '下一次质检指定可返修缺陷');
  }
  fault(id: string) {
    const u = this.state.units[id],
      d = this.nodes.find((x) => x.id === id);
    if (!u || !d || u.repair) return;
    u.repair = Math.ceil(d.repair);
    u.mode = 'fault';
    this.state.faults++;
    this.log(id, 'warning', '设备停机 · 等待维修');
  }
  repair(id: string) {
    const u = this.state.units[id];
    if (u?.repair) {
      u.repair = 0;
      u.mode = u.stopped ? 'fault' : u.active ? 'busy' : 'idle';
      this.log(id, 'system', '维修完成');
    }
  }
  private release(d: Device, u: Unit) {
    const s = this.state;
    if (
      s.t < (s.nextRelease[d.id] ?? 0) ||
      s.created - s.scrap >= this.p.order ||
      u.queue.length + Number(!!u.active) >= d.capacity
    )
      return;
    const pool = s.trayPools?.[d.id];
    if (pool && !pool.length) return;
    if (
      (this.returnRoutes.size > 0 || this.reworkRoutes.size > 0) &&
      this.nodes.some((station) => {
        const other = s.units[station.id];
        return (
          other.active &&
          (other.active.reworkStation || other.active.id < 0) &&
          other.active.nextStops?.[0] === d.id &&
          !other.remaining &&
          !other.stopped &&
          !other.repair &&
          !!this.layout.edges[edgeKey(station.id, d.id)]
        );
      })
    )
      return;
    let order: string | undefined, drawing: Drawing | undefined;
    if (this.p.orders?.length) {
      const issued = (s.issued ??= {});
      const job = this.p.orders
        .filter(
          (o) =>
            o.release <= s.t &&
            (!o.afterOrder ||
              (s.delivered?.['order-' + o.afterOrder] ?? 0) >=
                this.p.orders!.find((parent) => parent.id === o.afterOrder)!.quantity) &&
            (issued['order-' + o.id] ?? 0) - (s.rejected?.['order-' + o.id] ?? 0) < o.quantity,
        )
        .sort(
          (a, b) => b.priority - a.priority || a.due - b.due || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )[0];
      if (!job) return;
      order = job.id;
      drawing = job.drawing;
      const key = 'order-' + job.id;
      issued[key] = (issued[key] ?? 0) + 1;
    }
    const tray = pool?.pop();
    u.queue.push({
      id: ++s.created,
      born: s.t,
      entered: s.t,
      ...(order ? { order } : {}),
      ...(tray ? { tray } : {}),
      ...(drawing ? { spacer: { drawing, thickness: 4000 } } : {}),
    });
    s.nextRelease[d.id] = s.t + Math.max(1, Math.round(d.cycle * (1.6 - 1.1 * s.action[0])));
    this.log(d.id, 'process', '投料 #' + s.created + (order ? ' · ' + order : ''));
  }
  private hold(d: Device, u: Unit, reason: string) {
    if (u.reason !== reason) this.log(d.id, 'warning', reason);
    u.reason = reason;
    u.mode = 'blocked';
    u.wait++;
  }
  private permits(part: Part, from: string, to: string, offset = 0) {
    return part.nextStops ? part.nextStops[offset] === to : this.normalEdges.has(edgeKey(from, to));
  }
  private canAccept(d: Device, part: Part, entry: XYZ, afterArrival = 1) {
    const u = this.state.units[d.id];
    if (
      u.repair ||
      u.stopped ||
      u.returnLeft ||
      u.mode === 'charging' ||
      this.layout.obstructed.includes(d.id)
    )
      return false;
    if (d.kind === 'source' && part.id < 0 && this.trayHome.get(part.tray!) !== d.id) return false;
    if (
      d.kind === 'agv' &&
      (u.charge < 16 ||
        !this.outputs
          .get(d.id)!
          .some(
            (o) => this.permits(part, d.id, o.id, afterArrival) && this.layout.edges[edgeKey(d.id, o.id)],
          ))
    )
      return false;
    const count = u.queue.length + Number(!!u.active);
    if (count >= d.capacity) return false;
    if (
      this.transferZones
        .forLoad(d, part)
        .some((zone) => planarDistance(entry, zone.point) < zone.pitch - 1e-8)
    )
      return false;
    if (d.kind !== 'conveyor') return count === 0;
    if (part.tray && this.narrowBelts.has(d.id)) return false;
    const tail = u.queue.at(-1) ?? u.active;
    return !tail || followBelt(d, this.layout, tail, tail.belt ?? 0, part, entry) >= -1e-9;
  }
  private arrive(p: Part, id: string) {
    if (!p.nextStops) return;
    if (p.nextStops.shift() !== id) throw Error('工件偏离指定回路 ' + id);
    if (!p.nextStops.length) delete p.nextStops;
  }
  private enqueue(d: Device, p: Part, entry: XYZ) {
    this.arrive(p, d.id);
    // The previous station still needs its own entry coordinate to finish its drive stroke.
    const arrival = { ...p, entered: this.state.t, entry };
    delete arrival.transferTo;
    if (d.kind === 'conveyor') arrival.belt = 0;
    else delete arrival.belt;
    this.state.units[d.id].queue.push(arrival);
  }
  private finish(d: Device, u: Unit) {
    delete u.readySince;
    if (d.kind === 'transfer') delete u.exit;
    if (d.kind === 'source' && u.active) {
      const h = feedDimensions(d);
      const from = u.active.entry ? feedLocal(d, u.active.entry)[0] : h.x;
      const to =
        u.active.id < 0 ? h.x : feedLocal(d, support(d, this.layout.workStops[d.id]?.outlet ?? 1))[0];
      u.feedTravel = (u.feedTravel ?? 0) + to - from;
    }
    u.completed++;
    u.active = null;
    u.remaining = 0;
    u.mode = 'idle';
    delete u.reason;
    if (d.kind === 'agv') {
      u.trip++;
      u.returnTotal = Math.max(2, Math.ceil(length(this.layout.routes[d.id]) / 1.05));
      u.returnLeft = u.returnTotal;
    }
  }
  private chooseTransferLane(d: Device, part: Part) {
    const normal = part.id > 0 && !part.nextStops && !part.reworkStation;
    const assignments = normal
      ? this.p.orders?.find((o) => o.id === part.order)?.sortDestinations
      : undefined;
    const fixed = d.sorting ? assignments?.[d.id] : undefined;
    const s = this.state,
      open = new Set(
        this.nodes
          .filter(
            (n) => !s.units[n.id].stopped && !s.units[n.id].repair && !this.layout.obstructed.includes(n.id),
          )
          .map((n) => n.id),
      );
    const reachable = this.productionRoutes.reachable(open, assignments);
    const choices = this.outputs
      .get(d.id)!
      .filter(
        (o) =>
          this.permits(part, d.id, o.id) &&
          (!fixed || o.id === fixed) &&
          this.layout.edges[edgeKey(d.id, o.id)] &&
          open.has(o.id) &&
          (!normal || reachable.has(o.id)) &&
          this.canAccept(o, part, this.layout.edges[edgeKey(d.id, o.id)].exit),
      );
    const load = (n: Device) => {
      const u = s.units[n.id];
      return (u.active ? 1 + u.remaining / Math.max(1, u.duration) : 0) + u.queue.length;
    };
    const cost = (o: Device) =>
      load(o) +
      (o.kind === 'conveyor'
        ? Math.min(...(this.outputs.get(o.id) ?? []).map((n) => (open.has(n.id) ? load(n) : Infinity)))
        : 0);
    const counts = s.units[d.id].sorted ?? {};
    return choices.sort(
      (a, b) => cost(a) - cost(b) || (counts[a.id] ?? 0) - (counts[b.id] ?? 0) || a.id.localeCompare(b.id),
    )[0];
  }
  private canDrive(d: Device, from: Point, to: Point, route: Point[], startF: number, endF: number) {
    const n = Math.max(1, Math.ceil((Math.abs(endF - startF) * length(route)) / 0.1));
    const obstacles = [
      ...this.roadThisTick,
      ...this.carriers
        .filter((o) => o.id !== d.id)
        .map((o) => carrierBox(o, this.state.units[o.id].position)),
    ];
    const swept: ReturnType<typeof carrierBox>[] = [];
    for (let i = 0; i <= n; i++) {
      const center = i === 0 ? from : i === n ? to : atDistance(route, startF + ((endF - startF) * i) / n);
      const body = carrierBox(d, center);
      if (obstacles.some((o) => overlap(body, o, 0.012))) return false;
      swept.push(body);
    }
    this.roadThisTick.push(...swept);
    return true;
  }
  private process(d: Device, u: Unit, requestedRate: number) {
    const s = this.state,
      route = this.layout.routes[d.id];
    if (this.layout.obstructed.includes(d.id)) {
      this.hold(d, u, this.issueFor(d.id) ?? '设备实体干涉');
      return;
    }
    if (d.kind === 'agv') {
      if (u.returnLeft) {
        const rate = Math.min(requestedRate, u.returnTotal! / Math.max(2, length(route) / 1.05));
        const left = Math.max(0, u.returnLeft - rate);
        const f = u.returnLeft / u.returnTotal!,
          next = left / u.returnTotal!;
        const p = atDistance(route, next);
        if (!this.canDrive(d, u.position, p, route, f, next)) {
          this.hold(d, u, '返程路线有车，等待让行');
          return;
        }
        u.position = p;
        u.returnLeft = left;
        u.mode = u.returnLeft ? 'busy' : 'idle';
        delete u.reason;
        u.busy++;
        u.charge = Math.max(0, u.charge - 0.08 * rate);
        s.energy += (d.kw * 0.55 * (0.25 + 0.75 * rate ** 2)) / 3600;
        return;
      }
      if (u.mode === 'charging' || (!u.active && !u.queue.length && u.charge < 16)) {
        u.charge = Math.min(100, u.charge + 3);
        u.mode = u.charge >= 95 ? 'idle' : 'charging';
        s.energy += 1.8 / 3600;
        return;
      }
    }
    if (!u.active && u.queue.length) {
      const drawing = u.queue[0].spacer?.drawing;
      if (drawing && d.spacerOperation === 'grind' && u.toolDrawing !== drawing) {
        if (!u.setup) {
          const total = d.setupSeconds ?? 36;
          u.setup = { drawing, left: total, total };
          this.log(d.id, 'process', '换型 ' + u.toolDrawing + ' → ' + drawing);
        }
        u.mode = 'busy';
        u.setupTicks = (u.setupTicks ?? 0) + 1;
        u.busy++;
        s.energy += (d.kw * 0.25) / 3600;
        u.reason = '换型 ' + drawing + ' · 剩余 ' + --u.setup.left + ' 秒';
        if (!u.setup.left) {
          u.toolDrawing = drawing;
          u.setups = (u.setups ?? 0) + 1;
          delete u.setup;
          delete u.reason;
          this.log(d.id, 'process', '换型完成 · ' + drawing);
        }
        return;
      }
      if (d.kind === 'transfer') {
        const part = u.queue[0],
          to = this.chooseTransferLane(d, part);
        if (!to) {
          this.hold(d, u, '等待下游出料口可接收');
          return;
        }
        part.transferTo = to.id;
        u.exit = this.layout.edges[edgeKey(d.id, to.id)].exit;
        if (d.sorting && part.id > 0 && !part.nextStops && !part.reworkStation)
          u.sortWaitSeconds = (u.sortWaitSeconds ?? 0) + Math.max(0, s.t - part.entered - 1);
      }
      u.active = u.queue.shift()!;
      delete u.inspected;
      s.waiting += s.t - u.active.entered;
      const factor = ['cnc', 'injection'].includes(d.kind)
        ? 1.55 - 0.88 * s.action[1]
        : ['agv', 'conveyor', 'transfer'].includes(d.kind)
          ? 1.45 - 0.85 * s.action[2]
          : 1;
      const travel = d.kind === 'agv' ? length(route) / 1.35 / (unloadStart - loadEnd) : 0;
      const passThrough =
        u.active.reworkStation &&
        ['cnc', 'assembly', 'injection'].includes(d.kind) &&
        u.active.reworkStation !== d.id;
      const base =
        (d.kind === 'source' || passThrough ? 2 : d.cycle) * factor * (0.94 + 0.12 * this.uniform());
      if (u.active.reworkStation === d.id) {
        const key = 'inspection-' + u.active.nextStops?.at(-1);
        const pass = u.active.reworkByInspection?.[key] ?? u.active.reworkPasses;
        this.log(d.id, 'process', '精修工件 #' + u.active.id + ' · 第 ' + pass + ' 次');
      }
      const minimum =
        d.kind === 'source'
          ? feedSeconds(
              feedDimensions(d),
              feedMode(u.active),
              u.active.entry ? feedLocal(d, u.active.entry)[0] : 0,
              feedLocal(d, support(d, this.layout.workStops[d.id]?.outlet ?? 1))[0],
            )
          : d.kind === 'agv'
            ? 2
            : (this.minDriveTime.get(d.id) ?? 2);
      const stroke = d.kind === 'transfer' ? transferStroke(d, u.active.entry!, u.exit!, 0).duration : 0;
      u.duration = Math.max(minimum, 2, Math.ceil(stroke), Math.ceil(travel + base));
      u.remaining = u.duration * (1 - (u.active.belt ?? 0));
      u.mode = 'busy';
      delete u.reason;
      if (d.kind === 'agv') {
        const out = this.outputs
          .get(d.id)!
          .find((o) => this.permits(u.active!, d.id, o.id) && this.layout.edges[edgeKey(d.id, o.id)]);
        u.exit = out ? this.layout.edges[edgeKey(d.id, out.id)].exit : support(d, 0.5, route.at(-1));
      }
      if (this.uniform() < d.failure) this.fault(d.id);
      return;
    }
    if (!u.active) {
      u.mode = 'idle';
      delete u.reason;
      s.energy += (d.kw * 0.12) / 3600;
      return;
    }
    if (u.rejectLeft) {
      u.mode = 'busy';
      u.busy++;
      s.energy += (d.kw * 0.5) / 3600;
      if (!--u.rejectLeft) {
        u.isolated = (u.isolated ?? 0) + 1;
        this.book(d, u, 'scrap');
      }
      return;
    }
    const rate =
      d.kind === 'source'
        ? 1
        : Math.min(
            requestedRate,
            u.duration /
              (d.kind === 'transfer'
                ? transferStroke(d, u.active.entry!, u.exit!, 0).duration
                : (this.minDriveTime.get(d.id) ?? 2)),
          );
    if (d.kind === 'transfer' && u.active.transferTo) {
      const target = s.units[u.active.transferTo];
      if (target.stopped || target.repair) {
        this.hold(d, u, '已锁定 ' + u.active.transferTo + '，等待出料口恢复');
        return;
      }
    }
    const powerFactor = 0.25 + 0.75 * rate ** 2;
    if (d.kind === 'conveyor') {
      if (this.narrowBelts.has(d.id) && (u.active.tray || u.queue.some((p) => p.tray))) {
        this.hold(d, u, '输送面过窄，托盘停止前进');
        return;
      }
      const zones = this.transferZones.forLoad(d, u.active);
      let bound = 1;
      for (const zone of zones)
        bound = Math.min(bound, beltLimit(d, this.layout, u.active.entry, 1, zone.point, zone.pitch));
      const waiting = zones.length > 0 && bound < 1 - 1e-8 && (u.active.belt ?? 0) >= bound - 1e-8;
      const items = [u.active, ...u.queue];
      let moved = false;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const start = item.belt ?? 0;
        item.belt = Math.max(start, Math.min(bound, start + rate / u.duration));
        moved ||= item.belt > start + 1e-8;
        if (item.belt > 1 - 1e-8) item.belt = 1;
        if (i + 1 < items.length)
          bound = Math.max(0, followBelt(d, this.layout, item, item.belt, items[i + 1]));
      }
      u.remaining = u.duration * (1 - u.active.belt!);
      if (waiting) {
        this.hold(d, u, zones[0].target + ' 交接区占用，辊道积放');
        if (moved) u.busy++;
        s.energy += (d.kw * (moved ? 0.85 * powerFactor : 0.12)) / 3600;
        return;
      }
    } else if (u.remaining > 0) {
      if ((d.kind === 'cnc' || d.kind === 'assembly') && u.remaining === u.duration) {
        const check = d.kind === 'cnc' ? cncGuardObstruction : assemblyObstruction;
        const obstruction = check(d, u.active.id > 0, !!u.active.tray);
        if (obstruction) {
          this.hold(d, u, obstruction);
          return;
        }
      }
      const f = unitProgress(u),
        nextRemaining = Math.max(0, u.remaining - rate);
      const requested = 1 - nextRemaining / u.duration;
      const zones = this.transferZones.forLoad(d, u.active);
      const after = limitDischarge(d, this.layout, u, u.active, f, requested, zones);
      if (after <= f + 1e-9 && after < requested) {
        this.hold(d, u, zones[0].target + ' 交接区占用，等待放行');
        return;
      }
      if (d.kind === 'agv') {
        const pos = carrierPosition(route, after);
        const road = (v: number) => clamp01((v - loadEnd) / (unloadStart - loadEnd));
        if (!this.canDrive(d, u.position, pos, route, road(f), road(after))) {
          this.hold(d, u, '运输路线有车，等待让行');
          return;
        }
        u.position = pos;
        u.charge = Math.max(0, u.charge - (0.15 + 0.12 * s.action[2]) * rate);
      }
      u.remaining = after === requested ? nextRemaining : u.duration * (1 - after);
      const cutting = u.active.id > 0 && (!u.active.reworkStation || u.active.reworkStation === d.id);
      if (cutting && d.frontFace && cncCycle(after).cut === 1) u.active.frontMachined = true;
      if (cutting && d.finishBore && cncCycle(after).cut === 1) u.active.finishMachined = true;
      const piece = u.active.spacer;
      if (cutting && piece && cncCycle(f).cut < 1 && cncCycle(after).cut === 1) {
        if (d.spacerOperation === 'datum') {
          piece.datum = true;
          piece.thickness = Math.min(piece.thickness, 3940);
        }
        if (d.spacerOperation === 'grind' && piece.datum)
          grindSpacer(piece, d.id, d.quality, this.uniform(), this.uniform());
      }
      if (d.spacerOperation === 'gauge' && piece && after >= 0.5 && u.inspected !== u.active.id) {
        u.remaining = u.duration * 0.5;
        if (!piece.ground || !piece.washed) {
          this.hold(d, u, '测厚前需完成基准定位、精磨和清洗');
          return;
        }
        this.measure(d, u, piece);
      }
    }
    if (u.remaining > 0 || u.mode !== 'blocked') {
      u.busy++;
      u.mode = 'busy';
      delete u.reason;
    }
    s.energy += (d.kw * (d.kind === 'cnc' ? 0.45 + 1.4 * s.action[1] ** 2 : 0.85) * powerFactor) / 3600;
  }
  private issueFor(id: string) {
    const i = this.layout.issues.find((i) => i.devices.includes(id));
    return i ? i.devices.join(' → ') + ' · ' + i.message : undefined;
  }
  private book(d: Device, u: Unit, disposition: 'good' | 'scrap') {
    const s = this.state,
      part = u.active!;
    s[disposition]++;
    if (part.order) {
      const counts = disposition === 'good' ? (s.delivered ??= {}) : (s.rejected ??= {});
      const key = 'order-' + part.order;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    this.log(
      d.id,
      disposition === 'good' ? 'process' : 'warning',
      (disposition === 'good' ? '成品入账 #' : '质检报废 #') +
        part.id +
        (part.order ? ' · ' + part.order : ''),
    );
    if (s.good === this.p.order && s.deliveredAt === undefined) s.deliveredAt = s.t;
    if (!part.tray) {
      this.finish(d, u);
      return;
    }
    u.active = { id: -part.tray, tray: part.tray, born: s.t, entered: s.t };
  }
  private measure(d: Device, u: Unit, piece: Spacer) {
    const part = u.active!,
      route = this.reworkRoutes.get(d.id);
    const canRegrind =
      !!route &&
      this.byId.get(route.station)?.spacerOperation === 'grind' &&
      (part.reworkByInspection?.['inspection-' + d.id] ?? 0) < route.limit;
    let result = gaugeSpacer(piece, this.uniform(), canRegrind);
    if (u.nextInspection) {
      // Manual inspection injection is an offset of the gauge reading.
      const positive = u.nextInspection === 'rework';
      piece.measured = spacerDrawings[piece.drawing].nominal + (positive ? 32 : -32);
      result = positive && canRegrind ? '返磨' : '隔离';
      delete u.nextInspection;
    }
    u.inspected = part.id;
    piece.result = result;
    const records = (this.state.readings ??= []);
    records.push({
      t: this.state.t,
      id: part.id,
      order: part.order!,
      station: d.id,
      drawing: piece.drawing,
      measured: piece.measured!,
      result,
      passes: piece.ground!,
    });
    if (records.length > 80) records.shift();
    this.log(
      d.id,
      'process',
      '#' + part.id + ' · ' + piece.drawing + ' · ' + mm(piece.measured!) + ' mm · ' + result,
    );
    if (result === '隔离') u.rejectLeft = 4;
    if (part.reworkStation) delete part.reworkStation;
    if (result === '返磨' && route) {
      part.nextStops = route.stops.slice(1);
      part.reworkStation = route.station;
      part.reworkPasses = (part.reworkPasses ?? 0) + 1;
      const key = 'inspection-' + d.id;
      (part.reworkByInspection ??= {})[key] = (part.reworkByInspection?.[key] ?? 0) + 1;
      this.state.reworks = (this.state.reworks ?? 0) + 1;
    }
  }
  private transfer(d: Device, u: Unit) {
    if (!u.active || u.remaining > 0 || u.repair || u.stopped || this.layout.obstructed.includes(d.id))
      return;
    const s = this.state;
    let part = u.active;
    if (u.rejectLeft) return;
    if (d.spacerOperation === 'wash' && part.spacer) part.spacer.washed = true;

    if (d.kind === 'source' && part.id < 0) {
      s.trayPools![d.id].push(part.tray!);
      this.log(d.id, 'process', '空托盘 P' + part.tray + ' 已入盘仓');
      this.finish(d, u);
      return;
    }
    if (d.kind === 'inspection' && !part.spacer && part.id > 0 && u.inspected !== part.id) {
      u.inspected = part.id;
      const forced = u.nextInspection;
      delete u.nextInspection;
      const failed = this.uniform() > d.quality || !!forced;
      if (part.reworkStation) {
        this.log(d.id, 'process', '返修复检 #' + part.id + ' · ' + (failed ? '未通过' : '通过'));
        delete part.reworkStation;
      }
      if (failed) {
        const c = this.reworkRoutes.get(d.id);
        const key = 'inspection-' + d.id;
        const counts = part.reworkByInspection ?? {};
        const passes = counts[key] ?? 0;
        // Old event histories could be truncated. Keep their unassigned attempts against the old limit.
        const total = part.reworkPasses ?? 0;
        const unassigned = total - Object.values(counts).reduce((sum, count) => sum + count, 0);
        if (
          c &&
          passes + unassigned < c.limit &&
          forced !== 'scrap' &&
          (forced === 'rework' || this.uniform() < c.recoverable)
        ) {
          part.nextStops = c.stops.slice(1);
          part.reworkStation = c.station;
          part.reworkPasses = total + 1;
          (part.reworkByInspection ??= {})[key] = passes + 1;
          s.reworks = (s.reworks ?? 0) + 1;
          this.log(d.id, 'warning', '工件 #' + part.id + ' 待返修 → ' + c.station);
        } else {
          this.book(d, u, 'scrap');
          if (!u.active) return;
          part = u.active;
        }
      }
    }
    if (d.kind === 'sink' && !part.reworkStation) {
      if (part.spacer && part.spacer.result !== '合格') {
        this.hold(d, u, '该隔圈尚无合格测厚记录');
        return;
      }
      if (part.id > 0) {
        this.book(d, u, 'good');
        if (!u.active) return;
        part = u.active;
      }
      if (!part.nextStops) {
        const home = this.trayHome.get(part.tray!)!;
        const path = this.returnRoutes.get(edgeKey(d.id, home));
        if (!path) {
          this.hold(d, u, '托盘 P' + part.tray + ' 缺少到 ' + home + ' 的回程');
          return;
        }
        part.nextStops = [...path];
      }
    }
    const outputs = this.outputs
      .get(d.id)!
      .filter((o) => this.permits(part, d.id, o.id) && (!part.transferTo || part.transferTo === o.id));
    const choices = outputs.filter((o) => {
      const edge = this.layout.edges[edgeKey(d.id, o.id)];
      return (
        edge &&
        this.canAccept(o, part, handoffPoint(d, this.layout, edge.exit)) &&
        (d.kind !== 'agv' || !u.exit || distance(u.exit, edge.exit) < 0.001)
      );
    });
    if (!choices.length) {
      const reason =
        part.tray && outputs.length && outputs.every((o) => this.narrowBelts.has(o.id))
          ? outputs.map((o) => o.id).join('、') + ' 输送面过窄，托盘留在上游'
          : (this.issueFor(d.id) ?? (outputs.length ? '下游工位占用，工件留在出料点' : '出料端尚未连接'));
      this.hold(d, u, reason);
      return;
    }
    {
      const cost = (o: Device) => {
        const n = s.units[o.id];
        return n.queue.length * o.cycle + n.remaining;
      };
      choices.sort((a, b) => cost(a) - cost(b));
      const to = choices[0];
      const exit = handoffPoint(d, this.layout, this.layout.edges[edgeKey(d.id, to.id)].exit);
      if (d.kind === 'transfer' && d.sorting && part.id > 0 && !part.reworkStation && !part.nextStops) {
        const counts = (u.sorted ??= {});
        counts[to.id] = (counts[to.id] ?? 0) + 1;
        this.log(d.id, 'process', '移载 #' + part.id + ' · ' + (part.order ?? '') + ' → ' + to.id);
      }
      this.enqueue(to, part, exit);
    }
    this.finish(d, u);
  }
  tick(action: Action = this.state.action, rates?: StationRates) {
    const s = this.state;
    if (this.vehicleLine)
      return this.vehicleLine.tick(
        s,
        action,
        rates,
        (d, u) => this.release(d, u),
        (d, u, outcome) => this.book(d, u, outcome),
        (id, type, msg) => this.log(id, type, msg),
      );
    const positions = new Map<Part, number>();
    for (const d of this.belts) {
      const u = s.units[d.id];
      if (u.active) positions.set(u.active, u.active.belt ?? 0);
      for (const part of u.queue) positions.set(part, part.belt ?? 0);
    }
    s.action = action.map((x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0.5)) as Action;
    s.t++;
    this.transferZones.sample(s);
    this.roadThisTick = [];
    for (const d of this.nodes) {
      const u = s.units[d.id];
      const rate = stationRate(d, rates);
      if (d.kind === 'source' && rate > 0 && rate !== 1 && s.nextRelease[d.id] > s.t - 1)
        s.nextRelease[d.id] = Math.max(s.t, s.nextRelease[d.id] + 1 - rate);
      if (u.stopped) {
        u.mode = 'fault';
        u.down++;
        continue;
      }
      if (u.repair > 0) {
        u.down++;
        u.repair--;
        if (!u.repair) {
          u.mode = u.active ? 'busy' : 'idle';
          this.log(d.id, 'system', '维修完成');
        }
        continue;
      }
      if (
        d.kind === 'source' &&
        rate > 0 &&
        !u.active &&
        !u.queue.length &&
        !this.layout.obstructed.includes(d.id)
      )
        this.release(d, u);
      this.process(d, u, rate);
      if (
        d.kind === 'source' &&
        !u.active &&
        !u.queue.length &&
        !this.state.trayPools?.[d.id]?.length &&
        d.palletCount &&
        s.created - s.scrap < this.p.order &&
        !this.layout.obstructed.includes(d.id)
      ) {
        u.mode = 'blocked';
        u.reason = '等待回程托盘';
      }
    }
    const ready: Device[] = [];
    for (const d of this.nodes) {
      const u = s.units[d.id];
      if (this.tableFeeders.has(d.id) && u.active && !u.remaining && !u.stopped && !u.repair) {
        u.readySince ??= s.t;
        ready.push(d);
      } else this.transfer(d, u);
    }
    ready.sort(
      (a, b) =>
        s.units[a.id].readySince! - s.units[b.id].readySince! ||
        s.units[a.id].active!.entered - s.units[b.id].active!.entered ||
        a.id.localeCompare(b.id),
    );
    for (const d of ready) this.transfer(d, s.units[d.id]);
    for (const d of this.belts) {
      const u = s.units[d.id];
      const still = (p: Part) => Math.abs((p.belt ?? 0) - (positions.get(p) ?? Infinity)) < 1e-8;
      u.stillLoads = u.queue.reduce((n, p) => n + Number(still(p)), Number(!!u.active && still(u.active)));
      u.pileSeconds = (u.pileSeconds ?? 0) + Number(u.stillLoads >= 2);
    }
    return s;
  }
  settled() {
    return (
      this.state.good >= this.p.order &&
      !this.carriers.some((d) => this.state.units[d.id].returnLeft) &&
      Object.values(this.state.trayPools ?? {}).reduce((n, pool) => n + pool.length, 0) === this.trayHome.size
    );
  }
  step(action: Action = this.state.action, n = WINDOW) {
    const s = this.state,
      before = [s.good, s.energy, s.scrap];
    for (let i = 0; i < n; i++) this.tick(action);
    s.lastGood = s.good - before[0];
    s.lastEnergy = s.energy - before[1];
    s.lastScrap = s.scrap - before[2];
    const observation = this.observe();
    return {
      observation,
      reward: reward(observation),
      terminated: this.settled(),
      truncated: false,
    };
  }
  observe() {
    const s = this.state;
    const occ = (k: string) =>
      this.nodes
        .filter((d) => d.kind === k || (k === 'conveyor' && d.kind === 'transfer'))
        .reduce((v, d) => v + s.units[d.id].queue.length + Number(!!s.units[d.id].active), 0);
    const us = Object.values(s.units),
      cnc = this.nodes.filter((d) => d.kind === 'cnc'),
      a = this.nodes.find((d) => d.kind === 'agv');
    const wip = s.created - s.good - s.scrap;
    return [
      wip,
      ...['source', 'conveyor', 'cnc', 'robot', 'inspection', 'agv', 'warehouse'].map(occ),
      s.lastGood,
      s.lastEnergy,
      s.lastScrap,
      us.filter((u) => u.mode === 'blocked').length,
      us.filter((u) => u.repair > 0 || u.stopped).length,
      us.reduce((v, u) => v + (u.active ? 1 - u.remaining / u.duration : 0), 0) / Math.max(1, us.length),
      a ? s.units[a.id].charge / 100 : 0,
      this.nodes.find((d) => d.kind === 'source')?.cycle ?? 0,
      cnc.reduce((v, c) => v + c.cycle, 0) / Math.max(1, cnc.length),
      cnc.length,
      us.reduce((v, u) => v + u.busy, 0) / Math.max(1, s.t * us.length),
      a ? s.units[a.id].position[0] : 0,
      a ? s.units[a.id].position[1] : 0,
      us.reduce((v, u) => v + u.queue.reduce((m, b) => m + (b.id > 0 ? s.t - b.entered : 0), 0), 0) /
        Math.max(1, wip),
    ];
  }
  loopObservation(base = this.observe()) {
    let returning = 0,
      rework = 0;
    for (const u of Object.values(this.state.units)) {
      for (const part of u.active ? [...u.queue, u.active] : u.queue) {
        if (part.id < 0) returning++;
        if (part.reworkStation) rework++;
      }
    }
    const free = Object.values(this.state.trayPools ?? {}).reduce((n, pool) => n + pool.length, 0);
    return [...base, free, returning, rework, this.p.order - this.state.good];
  }
  metrics() {
    const s = this.state,
      us = Object.values(s.units),
      wip = s.created - s.good - s.scrap;
    const cnc = this.nodes.filter((d) =>
      this.vehicleLine ? d.kind === 'assembly' && d.vehicleRole !== 'repair' : d.kind === 'cnc',
    );
    const totalTime = s.t * Math.max(1, cnc.length),
      available = Math.max(0, totalTime - cnc.reduce((v, d) => v + s.units[d.id].down, 0));
    const ideal = cnc.reduce((v, d) => v + s.units[d.id].completed * d.cycle, 0),
      quality = s.good + s.scrap ? s.good / (s.good + s.scrap) : 0;
    return {
      good: s.good,
      wip,
      throughput: s.t ? (s.good * 3600) / s.t : 0,
      energy: s.energy,
      quality,
      utilization: us.reduce((v, u) => v + u.busy, 0) / Math.max(1, s.t * us.length),
      oee: (available / Math.max(1, totalTime)) * Math.min(1, ideal / Math.max(1, available)) * quality,
      wait:
        s.waiting /
        Math.max(
          1,
          us.reduce((v, u) => v + u.completed + Number(!!u.active), 0),
        ),
      faults: s.faults,
    };
  }
  render() {
    return this.nodes.map((d) => ({
      id: d.id,
      kind: d.kind,
      position: this.state.units[d.id].position,
      mode: this.state.units[d.id].mode,
      progress: 1 - this.state.units[d.id].remaining / this.state.units[d.id].duration,
    }));
  }
  check() {
    const s = this.state,
      parts: Part[] = [];
    for (const d of this.nodes) {
      const u = s.units[d.id];
      const items = [...u.queue, ...(u.active ? [u.active] : [])];
      if (
        items.length > d.capacity ||
        u.remaining < 0 ||
        !['idle', 'busy', 'fault', 'blocked', 'charging'].includes(u.mode)
      )
        throw Error('设备状态或缓冲区越界 ' + d.id);
      parts.push(...items);
    }
    if (this.vehicleLine) this.vehicleLine.check(s);
    const products = parts.filter((item) => item.id > 0 && !item.kit);
    const trays = new Set<number>();
    const addTray = (id: number, home?: string) => {
      if (!this.trayHome.has(id) || (home && this.trayHome.get(id) !== home) || trays.has(id))
        throw Error('周转托盘归属或编号不符 P' + id);
      trays.add(id);
    };
    for (const [home, pool] of Object.entries(s.trayPools ?? {})) for (const id of pool) addTray(id, home);
    for (const item of parts) {
      if (item.tray) addTray(item.tray);
      if (item.id <= 0 && item.id !== -(item.tray ?? 0)) throw Error('空托盘编号错误');
    }
    if (trays.size !== this.trayHome.size) throw Error('周转托盘守恒失败');
    if (this.p.orders?.length) {
      const live = new Map<string, number>();
      for (const part of products) if (part.order) live.set(part.order, (live.get(part.order) ?? 0) + 1);
      let accountedGood = 0,
        accountedScrap = 0,
        accountedIssued = 0;
      for (const o of this.p.orders) {
        const key = 'order-' + o.id,
          issued = s.issued?.[key] ?? 0,
          good = s.delivered?.[key] ?? 0,
          scrap = s.rejected?.[key] ?? 0;
        if (issued - scrap > o.quantity || issued !== good + scrap + (live.get(o.id) ?? 0))
          throw Error('工单收发数量不符 ' + o.id);
        accountedGood += good;
        accountedScrap += scrap;
        accountedIssued += issued;
      }
      if (accountedGood !== s.good || accountedScrap !== s.scrap || accountedIssued !== s.created)
        throw Error('工单明细与总账不符');
    }
    if (
      new Set(parts.map((x) => x.id)).size !== parts.length ||
      s.good > this.p.order ||
      s.created !== s.good + s.scrap + products.length
    )
      throw Error('物料守恒失败');
  }
}
