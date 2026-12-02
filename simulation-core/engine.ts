import { copy, productive, rng, type Device, type Project, type Point } from './project';
import { atDistance, length, carrierBox } from './route';
import { compileLayout, edgeKey, type Layout } from './layout';
import { keyOfPlan, type ArmPlan } from './armMotion';
import { clamp01, distance, overlap, partRadius, support, type XYZ } from './geometry';
import { carrierPosition, loadEnd, unloadStart } from './carrier';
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
  completed: number;
  reason?: string;
  job?: { from: string; to: string; partId: number; elapsed: number };
  exit?: XYZ;
  inspected?: number;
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
  units: Record<string, Unit>;
  events: Event[];
  lastGood: number;
  lastEnergy: number;
  lastScrap: number;
  action: Action;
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
export const reward = (o: number[]) => o[8] - 2.4 * o[9] - 0.028 * o[0] - 0.25 * o[10];
export class Factory {
  readonly p: Project;
  readonly nodes: Device[];
  readonly outputs = new Map<string, Device[]>();
  readonly layout: Layout;
  private readonly byId = new Map<string, Device>();
  private readonly beltLengths = new Map<string, number>();
  private readonly arms: Device[];
  private readonly carriers: Device[];
  private roadThisTick: ReturnType<typeof carrierBox>[] = [];
  private readonly armPlans = new Map<string, ArmPlan[]>();
  state: Snapshot;
  constructor(project: Project, snapshot?: Snapshot, layout?: Layout) {
    this.p = copy(project);
    this.nodes = this.p.devices.filter(productive);
    this.layout = layout ?? compileLayout(this.p);
    this.arms = this.nodes.filter((d) => d.kind === 'robot');
    this.carriers = this.nodes.filter((d) => d.kind === 'agv');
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
        this.p.links
          .filter((l) => l[0] === d.id)
          .map((l) => this.nodes.find((o) => o.id === l[1]))
          .filter((x): x is Device => !!x),
      );
      this.byId.set(d.id, d);
      if (d.kind === 'robot')
        this.armPlans.set(
          d.id,
          Object.values(this.layout.plans).filter(
            (p) => this.layout.plans[keyOfPlan(d.id, p.from, p.to)] === p,
          ),
        );
      if (d.kind === 'conveyor') {
        let total = 0;
        for (let i = 1; i <= 16; i++) total += distance(support(d, (i - 1) / 16), support(d, i / 16));
        this.beltLengths.set(d.id, total);
      }
    }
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
    };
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
      if (j && !this.layout.plans[keyOfPlan(d.id, j.from, j.to)]) throw Error('快照中的搬运轨迹与布局不匹配');
    }
    const prior = this.state;
    this.state = copy(s);
    try {
      this.check();
    } catch (e) {
      this.state = prior;
      throw e;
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
      u.mode = u.job || u.active ? 'busy' : 'idle';
      this.log(id, 'system', '维修完成');
    }
  }
  private release(d: Device, u: Unit) {
    const s = this.state;
    if (
      s.t < (s.nextRelease[d.id] ?? 0) ||
      s.created >= this.p.order ||
      u.queue.length + Number(!!u.active) >= d.capacity
    )
      return;
    let order: string | undefined;
    if (this.p.orders?.length) {
      const issued = (s.issued ??= {});
      const job = this.p.orders
        .filter((o) => o.release <= s.t && (issued['order-' + o.id] ?? 0) < o.quantity)
        .sort(
          (a, b) => b.priority - a.priority || a.due - b.due || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )[0];
      if (!job) return;
      order = job.id;
      const key = 'order-' + job.id;
      issued[key] = (issued[key] ?? 0) + 1;
    }
    u.queue.push({ id: ++s.created, born: s.t, entered: s.t, ...(order ? { order } : {}) });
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
  private canAccept(d: Device) {
    const u = this.state.units[d.id];
    if (
      u.repair ||
      u.returnLeft ||
      u.mode === 'charging' ||
      this.reserved(d.id) ||
      this.layout.obstructed.includes(d.id)
    )
      return false;
    if (
      d.kind === 'agv' &&
      (u.charge < 16 ||
        !this.outputs
          .get(d.id)!
          .some(
            (o) =>
              this.layout.edges[edgeKey(d.id, o.id)] || this.armPlans.get(o.id)?.some((p) => p.from === d.id),
          ))
    )
      return false;
    const count = u.queue.length + Number(!!u.active);
    if (count >= d.capacity) return false;
    if (d.kind !== 'conveyor') return count === 0;
    const tail = u.queue.at(-1) ?? u.active;
    return !tail || (tail.belt ?? 0) >= this.spacing(d);
  }
  private spacing(d: Device) {
    return Math.min(1, (2 * partRadius + 0.12) / this.beltLengths.get(d.id)!);
  }
  private enqueue(d: Device, p: Part, entry: XYZ) {
    p.entered = this.state.t;
    p.entry = entry;
    if (d.kind === 'conveyor') p.belt = 0;
    else delete p.belt;
    this.state.units[d.id].queue.push(p);
  }
  private finish(d: Device, u: Unit) {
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
      return j ? [this.layout.plans[keyOfPlan(d.id, j.from, j.to)].sweep] : [];
    });
  }
  private advanceArms() {
    for (const d of this.arms) {
      const u = this.state.units[d.id];
      if (u.repair || this.layout.obstructed.includes(d.id)) continue;
      if (!u.job) {
        const plans = this.armPlans.get(d.id)!;
        const possible = plans.filter((plan) => {
          const src = this.state.units[plan.from];
          return (
            src.active &&
            src.remaining === 0 &&
            (!src.exit || distance(src.exit, plan.pick) < 0.001) &&
            !src.repair &&
            !this.reserved(plan.from) &&
            this.canAccept(this.byId.get(plan.to)!)
          );
        });
        possible.sort(
          (a, b) => this.state.units[a.from].active!.entered - this.state.units[b.from].active!.entered,
        );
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
        u.job = { from: p.from, to: p.to, partId: this.state.units[p.from].active!.id, elapsed: 0 };
        u.duration = p.duration;
        u.remaining = p.duration;
        u.mode = 'busy';
        delete u.reason;
        if (this.uniform() < d.failure) this.fault(d.id);
        continue;
      }
      const j = u.job,
        plan = this.layout.plans[keyOfPlan(d.id, j.from, j.to)],
        src = this.state.units[j.from],
        dst = this.state.units[j.to];
      if ((j.elapsed < plan.gripAt && src.repair) || (j.elapsed < plan.releaseAt && dst.repair)) {
        this.hold(d, u, '交接工位故障，保持当前关节和工件位置');
        continue;
      }
      j.elapsed++;
      u.remaining = plan.duration - j.elapsed;
      u.mode = 'busy';
      delete u.reason;
      u.busy++;
      this.state.energy += (d.kw * 0.85) / 3600;
      if (j.elapsed === plan.gripAt) {
        if (src.active?.id !== j.partId) throw Error('抓取工件与预约不一致 ' + d.id);
        u.active = src.active;
        this.finish(this.byId.get(j.from)!, src);
      }
      if (j.elapsed === plan.releaseAt) {
        this.enqueue(this.byId.get(j.to)!, u.active!, plan.place);
        u.active = null;
        u.completed++;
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
  private process(d: Device, u: Unit) {
    const s = this.state,
      route = this.layout.routes[d.id];
    if (this.layout.obstructed.includes(d.id)) {
      this.hold(d, u, this.issueFor(d.id) ?? '设备实体干涉');
      return;
    }
    if (this.reserved(d.id)) return;
    if (d.kind === 'agv') {
      if (u.returnLeft) {
        const f = u.returnLeft / u.returnTotal!,
          next = (u.returnLeft - 1) / u.returnTotal!;
        const p = atDistance(route, next);
        if (!this.canDrive(d, u.position, p, route, f, next)) {
          this.hold(d, u, '返程路线有车，等待让行');
          return;
        }
        u.position = p;
        u.returnLeft--;
        u.mode = u.returnLeft ? 'busy' : 'idle';
        delete u.reason;
        u.busy++;
        u.charge = Math.max(0, u.charge - 0.08);
        s.energy += (d.kw * 0.55) / 3600;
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
      u.active = u.queue.shift()!;
      s.waiting += s.t - u.active.entered;
      const factor = ['cnc', 'injection'].includes(d.kind)
        ? 1.55 - 0.88 * s.action[1]
        : ['agv', 'conveyor'].includes(d.kind)
          ? 1.45 - 0.85 * s.action[2]
          : 1;
      const travel = d.kind === 'agv' ? length(route) / 1.35 / (unloadStart - loadEnd) : 0;
      const base = (d.kind === 'source' ? 2 : d.cycle) * factor * (0.94 + 0.12 * this.uniform());
      const minimum =
        d.kind === 'cnc'
          ? Math.max(8, Math.ceil((6 * d.depth * d.scale) / 2.25))
          : d.kind === 'conveyor'
            ? Math.ceil(this.beltLengths.get(d.id)! / 2)
            : 2;
      u.duration = Math.max(minimum, 2, Math.ceil(travel + base));
      u.remaining = u.duration * (1 - (u.active.belt ?? 0));
      u.mode = 'busy';
      delete u.reason;
      if (d.kind === 'agv') {
        const out = this.outputs.get(d.id)!.find((o) => this.layout.edges[edgeKey(d.id, o.id)]);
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
    if (d.kind === 'conveyor') {
      let bound = 1;
      for (const item of [u.active, ...u.queue]) {
        item.belt = Math.max(item.belt ?? 0, Math.min(bound, (item.belt ?? 0) + 1 / u.duration));
        if (item.belt > 1 - 1e-8) item.belt = 1;
        bound = Math.max(0, item.belt - this.spacing(d));
      }
      u.remaining = u.duration * (1 - u.active.belt!);
    } else if (u.remaining > 0) {
      if (d.kind === 'agv') {
        const f = 1 - u.remaining / u.duration,
          after = f + 1 / u.duration,
          pos = carrierPosition(route, after);
        const road = (v: number) => clamp01((v - loadEnd) / (unloadStart - loadEnd));
        if (!this.canDrive(d, u.position, pos, route, road(f), road(after))) {
          this.hold(d, u, '运输路线有车，等待让行');
          return;
        }
        u.position = pos;
        u.charge = Math.max(0, u.charge - 0.15 - 0.12 * s.action[2]);
      }
      u.remaining = Math.max(0, u.remaining - 1);
    }
    if (u.remaining > 0 || u.mode !== 'blocked') {
      u.busy++;
      u.mode = 'busy';
      delete u.reason;
    }
    s.energy += (d.kw * (d.kind === 'cnc' ? 0.45 + 1.4 * s.action[1] ** 2 : 0.85)) / 3600;
  }
  private issueFor(id: string) {
    const i = this.layout.issues.find((i) => i.devices.includes(id));
    return i ? i.devices.join(' → ') + ' · ' + i.message : undefined;
  }
  private transfer(d: Device, u: Unit) {
    if (
      !u.active ||
      u.remaining > 0 ||
      u.repair ||
      this.reserved(d.id) ||
      this.layout.obstructed.includes(d.id)
    )
      return;
    const s = this.state,
      part = u.active;
    if (d.kind === 'inspection' && u.inspected !== part.id) {
      u.inspected = part.id;
      if (this.uniform() > d.quality) {
        s.scrap++;
        this.log(d.id, 'warning', '质检剔除 #' + part.id);
        this.finish(d, u);
        return;
      }
    }
    if (d.kind === 'sink') {
      s.good++;
      this.log(d.id, 'process', '成品入账 #' + part.id + (part.order ? ' · ' + part.order : ''));
      this.finish(d, u);
      return;
    }
    const outputs = this.outputs.get(d.id)!;
    const choices = outputs.filter((o) => {
      const edge = this.layout.edges[edgeKey(d.id, o.id)];
      return (
        edge && this.canAccept(o) && (d.kind !== 'agv' || !u.exit || distance(u.exit, edge.exit) < 0.001)
      );
    });
    if (!choices.length) {
      const byArm = outputs.some((o) => this.armPlans.get(o.id)?.some((p) => p.from === d.id));
      this.hold(
        d,
        u,
        byArm
          ? '等待机械臂与下游工位就绪'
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
      this.enqueue(to, part, this.layout.edges[edgeKey(d.id, to.id)].exit);
    }
    this.finish(d, u);
  }
  tick(action: Action = this.state.action) {
    const s = this.state;
    s.action = action.map((x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0.5)) as Action;
    s.t++;
    this.roadThisTick = [];
    for (const d of this.nodes) {
      const u = s.units[d.id];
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
      if (d.kind === 'source' && !u.active && !u.queue.length && !this.layout.obstructed.includes(d.id))
        this.release(d, u);
      this.process(d, u);
    }
    for (const d of this.nodes) if (d.kind !== 'robot') this.transfer(d, s.units[d.id]);
    this.advanceArms();
    return s;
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
      terminated: s.good + s.scrap >= this.p.order,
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
      us.filter((u) => u.repair > 0).length,
      us.reduce((v, u) => v + (u.active ? 1 - u.remaining / u.duration : 0), 0) / Math.max(1, us.length),
      a ? s.units[a.id].charge / 100 : 0,
      this.nodes.find((d) => d.kind === 'source')?.cycle ?? 0,
      cnc.reduce((v, c) => v + c.cycle, 0) / Math.max(1, cnc.length),
      cnc.length,
      us.reduce((v, u) => v + u.busy, 0) / Math.max(1, s.t * us.length),
      a ? s.units[a.id].position[0] : 0,
      a ? s.units[a.id].position[1] : 0,
      us.reduce((v, u) => v + u.queue.reduce((m, b) => m + s.t - b.entered, 0), 0) / Math.max(1, wip),
    ];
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
    if (
      new Set(parts.map((x) => x.id)).size !== parts.length ||
      s.created !== s.good + s.scrap + parts.length
    )
      throw Error('物料守恒失败');
  }
}
