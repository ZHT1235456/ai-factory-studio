import {
  copy,
  orderTotal,
  productive,
  rng,
  scheduledOrders,
  transportLinks,
  validateSortDestinations,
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
import { keyOfPlan, payloadVariant, selectedPlan, type ArmPlan } from './armMotion';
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
  id: number;
  born: number;
  entry?: XYZ;
  belt?: number;
  entered: number;
  order?: string;
  tray?: number;
  finishMachined?: boolean;
  frontMachined?: boolean;
  backMachined?: boolean;
  backUp?: boolean;
  turnYaw?: number;
  parkedAt?: string;
  nextStops?: string[];
  reworkStation?: string;
  reworkPasses?: number;
  reworkByInspection?: Record<string, number>;
}
export interface Unit {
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
  loads?: number;
  unloads?: number;
  sorted?: Record<string, number>;
  sortWaitSeconds?: number;
  readySince?: number;
  feedTravel?: number;
  reason?: string;
  job?: {
    from: string;
    to: string;
    partId: number;
    elapsed: number;
    variant?: string;
    sortWait?: number;
    retreat?: boolean;
  };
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
  private readonly transferZones: TransferZones;
  private readonly arms: Device[];
  private readonly carriers: Device[];
  private readonly belts: Device[];
  private readonly minDriveTime = new Map<string, number>();
  private roadThisTick: ReturnType<typeof carrierBox>[] = [];
  private readonly armPlans = new Map<string, ArmPlan[]>();
  private readonly sortInputs = new Set<string>();
  readonly productionRoutes: ProductionRoutes;
  state: Snapshot;
  constructor(project: Project, snapshot?: Snapshot, layout?: Layout) {
    this.p = copy(project);
    this.nodes = this.p.devices.filter(productive);
    this.layout = layout ?? compileLayout(this.p);
    this.productionRoutes = new ProductionRoutes(this.p, this.layout);
    this.arms = this.nodes.filter((d) => d.kind === 'robot');
    this.carriers = this.nodes.filter((d) => d.kind === 'agv');
    this.belts = this.nodes.filter((d) => d.kind === 'conveyor');
    this.normalEdges = new Set(this.p.links.map(([a, b]) => edgeKey(a, b)));
    const links = transportLinks(this.p);
    for (const c of this.p.circuits ?? []) {
      if (c.kind === 'pallet') this.returnRoutes.set(edgeKey(c.stops[0], c.stops.at(-1)!), c.stops.slice(1));
      else this.reworkRoutes.set(c.stops[0], c);
    }
    const units: Record<string, Unit> = {};
    for (const d of this.nodes) {
      units[d.id] = {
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
      if (d.kind === 'robot') {
        const plans = Object.values(this.layout.plans).filter((p) => p.robot === d.id);
        this.armPlans.set(d.id, plans);
        if (d.sorting) for (const plan of plans) this.sortInputs.add(plan.from);
      }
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
    for (const d of this.arms) {
      const j = s.units[d.id].job;
      if (j && !selectedPlan(this.layout.plans[keyOfPlan(d.id, j.from, j.to)], j.variant))
        throw Error('快照中的搬运轨迹与布局不匹配');
    }
    const prior = this.state;
    this.state = copy(s);
    try {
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
    u.mode = stopped || u.repair ? 'fault' : u.active || u.job || u.returnLeft ? 'busy' : 'idle';
    this.log(id, 'system', stopped ? '人工停机，等待恢复' : '已解除人工停机');
  }
  inspectNext(id: string, outcome: 'scrap' | 'rework') {
    if (outcome !== 'scrap' && outcome !== 'rework') throw Error('未知的质检处置');
    if (this.byId.get(id)?.kind !== 'inspection') throw Error('请选择质检站');
    if (outcome === 'rework' && !this.reworkRoutes.has(id)) throw Error('请先配置返修回路');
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
      u.mode = u.stopped ? 'fault' : u.job || u.active ? 'busy' : 'idle';
      this.log(id, 'system', '维修完成');
    }
  }
  private release(d: Device, u: Unit) {
    const s = this.state;
    if (
      s.t < (s.nextRelease[d.id] ?? 0) ||
      s.created - s.scrap >= this.p.order ||
      this.reserved(d.id) ||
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
          !this.reserved(station.id) &&
          !!this.layout.edges[edgeKey(station.id, d.id)]
        );
      })
    )
      return;
    let order: string | undefined;
    if (this.p.orders?.length) {
      const issued = (s.issued ??= {});
      const job = this.p.orders
        .filter(
          (o) =>
            o.release <= s.t &&
            (issued['order-' + o.id] ?? 0) - (s.rejected?.['order-' + o.id] ?? 0) < o.quantity,
        )
        .sort(
          (a, b) => b.priority - a.priority || a.due - b.due || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )[0];
      if (!job) return;
      order = job.id;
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
  private reserved(id: string) {
    return this.arms.some((d) => {
      const j = this.state.units[d.id].job;
      return j && (j.from === id || j.to === id);
    });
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
      this.reserved(d.id) ||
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
            (o) =>
              this.permits(part, d.id, o.id, afterArrival) &&
              (this.layout.edges[edgeKey(d.id, o.id)] ||
                this.armPlans.get(o.id)?.some((p) => p.from === d.id)),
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
    if (d.kind === 'conveyor') arrival.belt = 0;
    else delete arrival.belt;
    this.state.units[d.id].queue.push(arrival);
  }
  private finish(d: Device, u: Unit) {
    delete u.readySince;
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
  private occupiedSweeps() {
    return this.arms.flatMap((d) => {
      const j = this.state.units[d.id].job;
      return j ? [selectedPlan(this.layout.plans[keyOfPlan(d.id, j.from, j.to)], j.variant)!.sweep] : [];
    });
  }
  private sortTrip(plan: ArmPlan, part: Part) {
    return plan.task !== 'unload' && part.id > 0 && !part.nextStops && !part.reworkStation;
  }
  private sortDestination(robot: Device, plan: ArmPlan, part: Part) {
    if (!robot.sorting || !this.sortTrip(plan, part)) return;
    const routes = this.p.orders?.find((o) => o.id === part.order)?.sortDestinations;
    return routes && Object.hasOwn(routes, robot.id) ? routes[robot.id] : undefined;
  }
  private armOrder(d: Device, a: ArmPlan, b: ArmPlan, rates?: StationRates, openLanes?: Set<string>) {
    const srcA = this.state.units[a.from],
      srcB = this.state.units[b.from];
    if (!d.sorting) return srcA.active!.entered - srcB.active!.entered;
    const oldest = (srcA.readySince ?? srcA.active!.entered) - (srcB.readySince ?? srcB.active!.entered);
    if (oldest) return oldest;
    if (a.from !== b.from) {
      const orders = this.p.orders;
      const oa = orders?.find((o) => o.id === srcA.active!.order),
        ob = orders?.find((o) => o.id === srcB.active!.order);
      return (
        (ob?.priority ?? 0) - (oa?.priority ?? 0) ||
        (oa?.due ?? Infinity) - (ob?.due ?? Infinity) ||
        a.from.localeCompare(b.from)
      );
    }
    const work = (id: string) => {
      const dest = this.byId.get(id)!,
        u = this.state.units[id];
      return (u.remaining + (u.queue.length + 1) * dest.cycle) / stationRate(dest, rates);
    };
    const counts = this.state.units[d.id].sorted;
    return (
      Number(!!openLanes?.has(b.to)) - Number(!!openLanes?.has(a.to)) ||
      work(a.to) - work(b.to) ||
      (counts?.[a.to] ?? 0) - (counts?.[b.to] ?? 0) ||
      a.duration - b.duration ||
      a.to.localeCompare(b.to)
    );
  }
  private advanceArms(rates?: StationRates) {
    for (const d of this.arms) {
      const u = this.state.units[d.id];
      if (u.repair || u.stopped || this.layout.obstructed.includes(d.id)) continue;
      if (!u.job) {
        const plans = this.armPlans.get(d.id)!;
        const possible = plans
          .flatMap((base) => {
            const part = this.state.units[base.from].active;
            if (!part) return [];
            const plan = selectedPlan(base, payloadVariant(base, part));
            return plan ? [plan] : [];
          })
          .filter((plan) => {
            const src = this.state.units[plan.from];
            const fixed = src.active && this.sortDestination(d, plan, src.active);
            return (
              src.active &&
              (!d.sorting ||
                !this.sortTrip(plan, src.active) ||
                this.productionRoutes.connected.has(plan.to)) &&
              (!fixed || fixed === plan.to) &&
              this.permits(src.active, plan.from, d.id) &&
              this.permits(src.active, d.id, plan.to, 1) &&
              src.remaining === 0 &&
              (!src.exit || distance(src.exit, plan.pick) < 0.001) &&
              !src.repair &&
              !src.stopped &&
              !this.reserved(plan.from) &&
              this.canAccept(this.byId.get(plan.to)!, src.active, plan.place, 2)
            );
          });
        if (possible.length > 1) {
          const openLanes = d.sorting
            ? this.productionRoutes.reachable(
                new Set(
                  this.nodes
                    .filter((n) => !this.state.units[n.id].stopped && !this.state.units[n.id].repair)
                    .map((n) => n.id),
                ),
              )
            : undefined;
          possible.sort((a, b) => this.armOrder(d, a, b, rates, openLanes));
        }
        const p = possible.find(
          (plan) =>
            !this.occupiedSweeps().some((b) => overlap(plan.sweep, b)) &&
            !this.carriers.some(
              (cart) =>
                cart.id !== plan.from &&
                cart.id !== plan.to &&
                overlap(plan.sweep, carrierBox(cart, this.state.units[cart.id].position)),
            ),
        );
        if (possible.length && !p) {
          this.hold(d, u, '搬运空间被其他机械臂或车辆占用');
          continue;
        }
        if (!p) {
          u.mode = 'idle';
          continue;
        }
        const part = this.state.units[p.from].active!;
        const variant = payloadVariant(this.layout.plans[keyOfPlan(d.id, p.from, p.to)], part);
        const sorting = d.sorting && this.sortTrip(p, part);
        u.job = {
          from: p.from,
          to: p.to,
          partId: part.id,
          elapsed: 0,
          ...(variant && { variant }),
          ...(sorting && { sortWait: this.state.t - (this.state.units[p.from].readySince ?? this.state.t) }),
        };
        u.duration = p.duration;
        u.remaining = p.duration;
        u.mode = 'busy';
        delete u.reason;
        if (this.uniform() < d.failure) this.fault(d.id);
        continue;
      }
      const j = u.job,
        plan = selectedPlan(this.layout.plans[keyOfPlan(d.id, j.from, j.to)], j.variant)!,
        src = this.state.units[j.from],
        dst = this.state.units[j.to];
      const rate = stationRate(d, rates);
      // Until the grip is confirmed the part belongs to the source. Reverse the approach along
      // the checked trajectory before choosing another branch. A held load keeps its reservation.
      if (
        d.sorting &&
        j.elapsed < plan.gripAt &&
        (j.retreat || src.stopped || src.repair || dst.stopped || dst.repair)
      ) {
        j.retreat = true;
        j.elapsed = Math.max(0, j.elapsed - rate);
        u.remaining = j.elapsed;
        u.busy++;
        this.state.energy += (d.kw * 0.85 * (0.25 + 0.75 * rate ** 2)) / 3600;
        u.mode = 'busy';
        if (!j.elapsed) {
          delete u.job;
          u.mode = 'idle';
        }
        continue;
      }
      if (
        (j.elapsed < (plan.task === 'unload' ? plan.fixtureAt![1] : plan.gripAt) &&
          (src.repair || src.stopped)) ||
        (j.elapsed < plan.releaseAt && (dst.repair || dst.stopped)) ||
        (plan.cell &&
          plan.task === 'unload' &&
          j.elapsed < (plan.cell.dockTimes?.[2] ?? 0) &&
          (src.repair || src.stopped))
      ) {
        this.hold(d, u, '交接工位故障，保持当前关节和工件位置');
        continue;
      }
      const nextEvent = [
        plan.gripAt,
        ...(plan.cell?.dockTimes ?? []),
        ...Object.values(plan.cell?.nest ?? {}),
        ...(plan.fixtureAt ?? []),
        plan.releaseAt,
        plan.duration,
      ].filter((t) => t > j.elapsed);
      j.elapsed = Math.min(...nextEvent, j.elapsed + rate);
      u.remaining = plan.duration - j.elapsed;
      u.mode = 'busy';
      delete u.reason;
      u.busy++;
      this.state.energy += (d.kw * 0.85 * (0.25 + 0.75 * rate ** 2)) / 3600;
      if (j.elapsed === plan.gripAt) {
        if (src.active?.id !== j.partId) throw Error('抓取工件与预约不一致 ' + d.id);
        u.active = src.active;
        this.arrive(u.active, d.id);
        this.finish(this.byId.get(j.from)!, src);
      }
      if (j.elapsed === plan.releaseAt) {
        this.enqueue(this.byId.get(j.to)!, u.active!, plan.place);
        if (j.sortWait !== undefined) {
          const counts = (u.sorted ??= {});
          counts[j.to] = (counts[j.to] ?? 0) + 1;
          u.sortWaitSeconds = (u.sortWaitSeconds ?? 0) + j.sortWait;
          this.log(
            d.id,
            'process',
            '分拣 #' +
              j.partId +
              (u.active!.order ? ' · ' + u.active!.order : '') +
              ' → ' +
              this.byId.get(j.to)!.name +
              ' (' +
              j.to +
              ')',
          );
        }
        if (plan.task) {
          const counter = plan.task === 'load' ? 'loads' : 'unloads';
          u[counter] = (u[counter] ?? 0) + 1;
          this.log(
            d.id,
            'process',
            (plan.task === 'load' ? '装入工装' : '移至出料位') +
              ' #' +
              j.partId +
              ' · ' +
              plan.from +
              ' → ' +
              plan.to,
          );
        }
        u.active = null;
        u.completed++;
      }
      if (plan.cell?.dockTimes && u.active) {
        const [land, , lift] = plan.cell.dockTimes;
        if (plan.task === 'load' && j.elapsed === land) u.active.parkedAt = plan.to;
        if (plan.task === 'unload' && j.elapsed === lift) delete u.active.parkedAt;
      }
      if (plan.cell?.nest && j.elapsed === plan.cell.nest.turned && u.active) {
        u.active.backUp = true;
        u.active.turnYaw = (this.byId.get(plan.to)!.yaw * Math.PI) / 180;
        this.log(plan.to, 'process', '翻面到位 · 背面朝上 #' + j.partId);
      }
      if (j.elapsed === plan.duration) {
        delete u.job;
        u.mode = 'idle';
      }
    }
  }
  private canDrive(d: Device, from: Point, to: Point, route: Point[], startF: number, endF: number) {
    const n = Math.max(1, Math.ceil((Math.abs(endF - startF) * length(route)) / 0.1));
    const obstacles = [
      ...this.occupiedSweeps(),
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
    if (this.reserved(d.id)) return;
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
    if (d.kind === 'source' && !u.active && u.queue.length && this.reserved(d.id)) return;
    if (!u.active && u.queue.length) {
      u.active = u.queue.shift()!;
      delete u.inspected;
      s.waiting += s.t - u.active.entered;
      const factor = ['cnc', 'injection'].includes(d.kind)
        ? 1.55 - 0.88 * s.action[1]
        : ['agv', 'conveyor'].includes(d.kind)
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
      u.duration = Math.max(minimum, 2, Math.ceil(travel + base));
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
    if (
      d.backFace &&
      u.active.id > 0 &&
      (!u.active.backUp || (u.active.tray && u.active.parkedAt !== d.id))
    ) {
      this.hold(d, u, '等待背面朝上的裸环件在夹具中定位');
      return;
    }
    if (d.frontFace && u.active.backUp && (!u.active.reworkStation || u.active.reworkStation === d.id)) {
      this.hold(d, u, '正面锪平需要工件正面朝上');
      return;
    }
    const rate =
      d.kind === 'source' ? 1 : Math.min(requestedRate, u.duration / (this.minDriveTime.get(d.id) ?? 2));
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
        const obstruction = check(d, u.active.id > 0, !!u.active.tray && !u.active.parkedAt);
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
      if (cutting && (d.frontFace || d.backFace) && cncCycle(after).cut === 1) {
        if (d.backFace) u.active.backMachined = true;
        else if (!u.active.backUp) u.active.frontMachined = true;
      }
      if (d.robotTended && !u.remaining && cutting) {
        u.active.finishMachined = true;
        this.log(
          d.id,
          'process',
          (d.backFace ? '背面内孔倒角完成 #' : '精加工完成 #') + u.active.id + '，工装等待取件',
        );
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
  private transfer(d: Device, u: Unit) {
    if (
      !u.active ||
      u.remaining > 0 ||
      u.repair ||
      u.stopped ||
      this.reserved(d.id) ||
      this.layout.obstructed.includes(d.id)
    )
      return;
    const s = this.state;
    let part = u.active;
    if (this.sortInputs.has(d.id)) u.readySince ??= s.t;
    if (d.kind === 'source' && part.id < 0) {
      s.trayPools![d.id].push(part.tray!);
      this.log(d.id, 'process', '空托盘 P' + part.tray + ' 已入盘仓');
      this.finish(d, u);
      return;
    }
    if (d.kind === 'inspection' && part.id > 0 && u.inspected !== part.id) {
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
    const outputs = this.outputs.get(d.id)!.filter((o) => this.permits(part, d.id, o.id));
    const choices = outputs.filter((o) => {
      const edge = this.layout.edges[edgeKey(d.id, o.id)];
      return (
        edge &&
        this.canAccept(o, part, handoffPoint(d, this.layout, edge.exit)) &&
        (d.kind !== 'agv' || !u.exit || distance(u.exit, edge.exit) < 0.001)
      );
    });
    if (!choices.length) {
      const fixedTargets = new Set<string>();
      const armTargets = outputs.flatMap((o) =>
        (this.armPlans.get(o.id) ?? [])
          .filter((p) => {
            if (p.from !== d.id || !this.permits(part, o.id, p.to, 1)) return false;
            const fixed = this.sortDestination(o, p, part);
            if (fixed) fixedTargets.add(fixed);
            return !fixed || fixed === p.to;
          })
          .map((p) => p.to),
      );
      if (part.tray) {
        const targets = outputs
          .filter((o) => o.kind !== 'robot')
          .map((o) => o.id)
          .concat(armTargets);
        if (targets.length && targets.every((id) => this.narrowBelts.has(id))) {
          this.hold(d, u, targets.join('、') + ' 输送面过窄，托盘留在上游');
          return;
        }
      }
      if (fixedTargets.size) {
        this.hold(d, u, '工单 ' + part.order + ' 等待指定支线 ' + [...fixedTargets].join('、') + ' 接收');
        return;
      }
      this.hold(
        d,
        u,
        armTargets.length
          ? d.robotTended
            ? '精加工完成，等待机械臂卸料'
            : '等待机械臂与下游工位就绪'
          : (this.issueFor(d.id) ?? (outputs.length ? '下游工位占用，工件留在出料点' : '出料端尚未连接')),
      );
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
      this.enqueue(to, part, exit);
    }
    this.finish(d, u);
  }
  tick(action: Action = this.state.action, rates?: StationRates) {
    const s = this.state;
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
          u.mode = u.job || u.active ? 'busy' : 'idle';
          this.log(d.id, 'system', '维修完成');
        }
        continue;
      }
      if (d.kind === 'robot') continue;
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
    for (const d of this.nodes) if (d.kind !== 'robot') this.transfer(d, s.units[d.id]);
    this.advanceArms(rates);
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
      !this.arms.some((d) => this.state.units[d.id].job) &&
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
        .filter((d) => d.kind === k)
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
    const cnc = this.nodes.filter((d) => d.kind === 'cnc');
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
    const products = parts.filter((item) => item.id > 0);
    const trays = new Set<number>();
    const addTray = (id: number, home?: string) => {
      if (!this.trayHome.has(id) || (home && this.trayHome.get(id) !== home) || trays.has(id))
        throw Error('周转托盘归属或编号不符 P' + id);
      trays.add(id);
    };
    for (const [home, pool] of Object.entries(s.trayPools ?? {})) for (const id of pool) addTray(id, home);
    for (const item of parts) {
      if (item.tray) addTray(item.tray);
      if (item.parkedAt && (!item.tray || !this.byId.get(item.parkedAt)?.backFace))
        throw Error('环件与停靠座上的托盘配对错误 #' + item.id);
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
