import type { Action, Part, Snapshot, Unit } from './engine';
import { edgeKey, type Layout } from './layout';
import { rng, type Device, type Project } from './project';
import { stationRate, type StationRates } from './stationRates';
import {
  cellCenter,
  emptyLedger,
  isFeeder,
  isKit,
  kitIdBase,
  kitNames,
  kits,
  mainStages,
  sideNest,
  stageNames,
  vin,
  type Kit,
} from './vehicle';

type Log = (id: string, type: 'warning' | 'process' | 'system', message: string) => void;
type BodyRelease = (d: Device, u: Unit) => void;
type Book = (d: Device, u: Unit, disposition: 'good' | 'scrap') => void;
const random = (s: Snapshot) => (s.rng = rng(s.rng)) / 4294967296;
const socket = (id: string, side: boolean) => id + (side ? '/kit' : '/car');
// Closing a source's release gate leaves its accepted skid free to clear the station.
const runningRate = (d: Device, rates?: StationRates) =>
  stationRate(d, rates) || (d.kind === 'source' ? 1 : 0);
export class VehicleLine {
  readonly cells: Device[];
  readonly byId: Map<string, Device>;
  readonly next = new Map<string, Device[]>();
  readonly blocked: Set<string>;
  constructor(p: Project, layout: Layout) {
    this.cells = p.devices.filter((d) => d.vehicleRole);
    this.byId = new Map(this.cells.map((d) => [d.id, d]));
    this.blocked = new Set(layout.obstructed);
    for (const d of this.cells) this.next.set(d.id, []);
    for (const [a, b] of p.links)
      if (layout.edges[edgeKey(a, b)] && this.byId.has(a) && this.byId.has(b))
        this.next.get(a)!.push(this.byId.get(b)!);
  }
  private start(s: Snapshot, d: Device, u: Unit, part: Part) {
    u.active = part;
    part.entered = s.t;
    u.mode = 'busy';
    delete u.reason;
    delete u.done;
    u.duration = Math.max(2, Math.round(d.cycle * (0.94 + 0.12 * random(s))));
    u.remaining = u.duration;
    if (d.failure && random(s) < d.failure) {
      u.repair = Math.ceil(d.repair);
      s.faults++;
    }
  }
  tick(
    s: Snapshot,
    action: Action,
    rates: StationRates | undefined,
    release: BodyRelease,
    book: Book,
    log: Log,
  ) {
    const ledger = (s.vehicleLine ??= emptyLedger()),
      locked = new Set<string>(),
      reserved = new Set<string>(),
      worked = new Set<string>();
    s.action = action.map((v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.5))) as Action;
    s.t++;
    const hold = (d: Device, u: Unit, reason: string) => {
      if (u.reason !== reason) log(d.id, 'warning', reason);
      u.mode = 'blocked';
      u.reason = reason;
      if (!worked.has(d.id)) {
        u.wait++;
        if (u.active) s.waiting++;
        s.energy += (d.kw * 0.08) / 3600;
      }
    };
    const receive = (d: Device, u: Unit, outcome: '放行' | '隔离') => {
      const part = u.active!,
        car = part.car!;
      ledger.receipts.push({
        id: part.id,
        order: part.order!,
        at: s.t,
        repairs: car.repairs,
        serials: { ...car.serials },
        outcome,
      });
      if (ledger.receipts.length > 60) ledger.receipts.shift();
      delete u.done;
      delete u.move;
      book(d, u, outcome === '放行' ? 'good' : 'scrap');
    };
    for (const d of this.cells) {
      const u = s.units[d.id];
      if (u.move) reserved.add(socket(u.move.to, u.move.side));
      if (u.stopped || u.repair > 0 || this.blocked.has(d.id)) {
        locked.add(d.id);
        if (this.blocked.has(d.id)) hold(d, u, '滑橇接口或设备空间受阻');
        else {
          u.mode = 'fault';
          u.down++;
          if (!u.stopped && u.repair > 0) u.repair--;
        }
      }
    }
    for (const d of this.cells) {
      const u = s.units[d.id],
        role = d.vehicleRole!,
        rate = stationRate(d, rates);
      if (locked.has(d.id)) continue;
      if (!u.active && !reserved.has(socket(d.id, false))) {
        if (role === 'body' && rate > 0) {
          if (s.nextRelease[d.id] > s.t - 1)
            s.nextRelease[d.id] = Math.max(s.t, s.nextRelease[d.id] + 1 - rate);
          release(d, u);
          const part = u.queue.shift();
          if (part) {
            part.car = { step: 0, repairs: 0, serials: {} };
            this.start(s, d, u, part);
          }
        } else if (role === 'kitSource' && rate > 0 && ledger.issued[d.vehicleKit!] < s.created) {
          const kit = d.vehicleKit!;
          ledger.issued[kit]++;
          this.start(s, d, u, { id: kitIdBase + ++ledger.serial, kit, born: s.t, entered: s.t });
        }
      }
      const part = u.active;
      if (u.repair) {
        u.mode = 'fault';
        continue;
      }
      if (!part) {
        u.mode = 'idle';
        delete u.reason;
        s.energy += (d.kw * 0.08) / 3600;
        continue;
      }
      if (u.move || u.done) continue;
      if (part.car && role !== 'turn' && role !== 'repair' && mainStages[part.car.step] !== role) {
        hold(d, u, '待完成上道工序 ' + stageNames[mainStages[part.car.step] ?? 'dispatch']);
        continue;
      }
      if (part.car && isKit(role) && u.sideKit?.kit !== role) {
        hold(d, u, '缺料 · ' + kits[role][0]);
        ledger.starved[role]++;
        continue;
      }
      const speed =
        runningRate(d, rates) *
        (isFeeder(d) || role === 'turn' ? 0.75 + 0.5 * s.action[2] : 0.76 + 0.48 * s.action[1]);
      u.remaining = Math.max(0, u.remaining - speed);
      u.busy++;
      u.mode = 'busy';
      delete u.reason;
      worked.add(d.id);
      s.energy += (d.kw * (0.24 + 0.76 * speed * speed)) / 3600;
      if (u.remaining > 0) continue;
      u.done = true;
      if (!part.car || role === 'turn') continue;
      const car = part.car;
      if (isKit(role)) {
        car.serials[role] = u.sideKit!.id;
        ledger.fitted[role]++;
        delete u.sideKit;
        log(d.id, 'process', vin(part.id) + ' · ' + kits[role][0] + '装配完成');
      }
      if (role === 'repair') {
        if (car.defect === 'isolate') {
          for (const station of this.cells)
            if (s.units[station.id].returnCar === part.id) delete s.units[station.id].returnCar;
          receive(d, u, '隔离');
          continue;
        }
        car.repairs++;
        delete car.defect;
        log(d.id, 'process', vin(part.id) + ' 完成返修，返回终检');
        continue;
      }
      if (role === 'audit') {
        const forced = u.nextInspection;
        delete u.nextInspection;
        if (random(s) > d.quality || forced) {
          car.defect = forced === 'scrap' || car.repairs >= 2 ? 'isolate' : 'repair';
          if (car.defect === 'repair') s.reworks = (s.reworks ?? 0) + 1;
          log(d.id, 'warning', vin(part.id) + ' 终检未放行，转离线处置');
          continue;
        }
      }
      if (role === 'dispatch') {
        if (kitNames.some((k) => !car.serials[k]) || car.defect) throw Error('整车放行缺少装配或检验记录');
        receive(d, u, '放行');
        continue;
      }
      car.step++;
    }
    // Reserve the destination until the complete skid or sequenced kit reaches it.
    for (const d of this.cells) {
      const u = s.units[d.id],
        part = u.active;
      if (!part || !u.done || locked.has(d.id) || u.repair) continue;
      if (!u.move) {
        const targets = this.next.get(d.id)!;
        const to = targets.find((target) => {
          if (locked.has(target.id)) return false;
          const next = s.units[target.id],
            side = !!part.kit && !isFeeder(target);
          if (reserved.has(socket(target.id, side))) return false;
          if (side) return !next.sideKit && part.kit === target.vehicleRole;
          if (next.active || (next.returnCar && next.returnCar !== part.id)) return false;
          if (part.kit) return isFeeder(target) && target.vehicleKit === part.kit;
          if (part.car?.defect) return target.vehicleRole === 'repair';
          return target.vehicleRole === 'turn' || target.vehicleRole === mainStages[part.car!.step];
        });
        if (!to) {
          hold(d, u, targets.length ? '等待接收工位放行' : '工艺出口未对接');
          continue;
        }
        const side = !!part.kit && !isFeeder(to);
        const a = cellCenter(d),
          b = side ? sideNest(to) : cellCenter(to);
        const len =
          d.vehicleRole === 'turn' || to.vehicleRole === 'turn' ? 12 : Math.hypot(a[0] - b[0], a[2] - b[2]);
        const metresPerSecond = part.car?.defect ? 0.72 : 1;
        u.move = { to: to.id, side, progress: 0, duration: Math.max(3, Math.ceil(len / metresPerSecond)) };
        reserved.add(socket(to.id, side));
        if (to.vehicleRole === 'repair') u.returnCar = part.id;
      }
      const move = u.move,
        to = this.byId.get(move.to)!;
      if (locked.has(to.id)) {
        hold(d, u, '接收工位停机，移送暂停');
        continue;
      }
      u.mode = 'busy';
      delete u.reason;
      if (!worked.has(d.id)) {
        u.busy++;
        s.energy += (d.kw * 0.33) / 3600;
      }
      move.progress = Math.min(
        1,
        move.progress +
          ((0.75 + 0.5 * s.action[2]) * Math.min(runningRate(d, rates), runningRate(to, rates))) /
            move.duration,
      );
      if (move.progress < 1) continue;
      const dest = s.units[to.id];
      if (move.side) {
        dest.sideKit = part;
        part.entered = s.t;
      } else {
        this.start(s, to, dest, part);
        if (dest.returnCar === part.id) delete dest.returnCar;
      }
      u.active = null;
      u.remaining = 0;
      u.mode = 'idle';
      u.completed++;
      delete u.move;
      delete u.done;
      delete u.reason;
    }
    return s;
  }
  check(s: Snapshot) {
    const v = s.vehicleLine;
    if (!v) throw Error('整车快照缺少模块台账');
    const loose = new Map<Kit, number>(),
      ids = new Set<number>(),
      reserved = new Set<string>();
    for (const d of this.cells) {
      const u = s.units[d.id];
      if (u.sideKit && u.sideKit.kit !== d.vehicleRole) throw Error('模块与工位不匹配 ' + d.id);
      if (u.active?.kit && (!isFeeder(d) || d.vehicleKit !== u.active.kit)) throw Error('模块偏离供料线');
      if (u.active?.car && isFeeder(d)) throw Error('车身占用模块供料设备');
      for (const p of [u.active, u.sideKit]) {
        if (!p) continue;
        if (p.kit) {
          if (ids.has(p.id) || !isKit(p.kit) || p.id <= kitIdBase || p.id > kitIdBase + v.serial)
            throw Error('模块序列号无效');
          ids.add(p.id);
          loose.set(p.kit, (loose.get(p.kit) ?? 0) + 1);
        } else if (
          !p.car ||
          !Number.isInteger(p.car.step) ||
          p.car.step < 0 ||
          p.car.step >= mainStages.length
        )
          throw Error('整车工序记录无效');
        else
          for (const k of kitNames) {
            if (mainStages.indexOf(k) < p.car.step !== Object.hasOwn(p.car.serials, k))
              throw Error('整车随车记录与安装工序不符');
            const n = p.car.serials[k];
            if (n) {
              if (ids.has(n) || n <= kitIdBase || n > kitIdBase + v.serial) throw Error('模块重复安装');
              ids.add(n);
            }
          }
      }
      if (u.move) {
        const key = socket(u.move.to, u.move.side),
          dest = s.units[u.move.to];
        if (
          !u.active ||
          !dest ||
          !this.next.get(d.id)?.some((t) => t.id === u.move!.to) ||
          u.move.progress < 0 ||
          u.move.progress > 1 ||
          reserved.has(key) ||
          (u.move.side ? dest.sideKit : dest.active)
        )
          throw Error('移送目标未正确预留');
        reserved.add(key);
      }
    }
    if (kitNames.reduce((n, k) => n + v.issued[k], 0) !== v.serial) throw Error('备料序列与台账不符');
    for (const k of kitNames)
      if (
        !Number.isInteger(v.issued[k]) ||
        !Number.isInteger(v.fitted[k]) ||
        v.fitted[k] < 0 ||
        v.issued[k] > s.created ||
        v.issued[k] !== v.fitted[k] + (loose.get(k) ?? 0)
      )
        throw Error(kits[k][0] + ' 收发不平');
  }
}
