import { upgradeTransferProject } from './upgradeTransferProject';
import { isDrawing, type Drawing, type SpacerOperation } from './spacers';
import { isFeeder, isKit, roleKind, stageNames, type Kit, type VehicleRole } from './vehicle';
export const specs = {
  source: ['原料供给站', 'IN', '物流', 2.2, 1.7, 1.6, 7, 0.5],
  cnc: ['数控加工中心', 'CNC', '加工', 3.2, 2.25, 2.6, 13, 14],
  transfer: ['顶升移载台', 'TR', '物流', 1.4, 4.8, 0.92, 4, 1.3],
  conveyor: ['工业传送带', 'CV', '物流', 4, 0.9, 0.92, 3, 0.8],
  agv: ['自主搬运车', 'AGV', '物流', 1.5, 0.9, 0.62, 4, 1.2],
  inspection: ['视觉质检站', 'QC', '加工', 1.65, 1.35, 1.9, 5, 1.4],
  warehouse: ['自动化立体仓库', 'AS', '仓储', 4.8, 1.6, 3.5, 4, 2.5],
  sink: ['成品出口', 'OUT', '物流', 2.1, 1.6, 1.15, 2, 0.3],
  rack: ['工业货架', 'RK', '仓储', 2.6, 1.3, 2.8, 3, 0.1],
  stacker: ['巷道堆垛机', 'ST', '仓储', 1.6, 1.0, 3.2, 5, 2.8],
  pallet: ['木托盘', 'PL', '仓储', 1.2, 0.8, 0.15, 1, 0],
  tote: ['周转箱', 'BX', '仓储', 0.6, 0.4, 0.35, 1, 0],
  injection: ['注塑机', 'IM', '加工', 4.1, 1.55, 2.3, 16, 18],
  assembly: ['装配工作站', 'AT', '加工', 1.8, 1.3, 1.8, 6, 2.1],
  camera: ['工业相机', 'CM', '设施', 0.45, 0.45, 1.8, 1, 0.04],
  sensor: ['光电传感器', 'SE', '设施', 0.28, 0.28, 0.9, 1, 0.01],
  plc: ['PLC 控制柜', 'PLC', '设施', 0.88, 0.55, 1.85, 1, 0.4],
  fence: ['安全围栏', 'SF', '设施', 2.5, 0.1, 1.6, 1, 0],
  pipe: ['架空管道', 'PP', '设施', 3.5, 0.35, 2.9, 1, 0],
  frame: ['厂房钢架', 'FR', '设施', 4.2, 0.42, 4.1, 1, 0],
  light: ['工业照明', 'LT', '设施', 1.2, 0.28, 3.6, 1, 0.08],
  vent: ['通风机组', 'HV', '设施', 1.8, 0.85, 1.1, 1, 0.6],
  marking: ['地面安全标线', 'LN', '设施', 3.2, 0.18, 0.012, 1, 0],
} as const;
export type Kind = keyof typeof specs;
export type Point = [number, number];
export type Section = '直线' | '转弯' | '倾斜' | '分流' | '汇流';
export interface Device {
  id: string;
  kind: Kind;
  name: string;
  group: string;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  width: number;
  depth: number;
  height: number;
  color: string;
  material: '喷漆钢' | '铝合金' | '不锈钢';
  cycle: number;
  capacity: number;
  kw: number;
  failure: number;
  repair: number;
  quality: number;
  mass: number;
  friction: number;
  route: Point[];
  section: Section;
  palletCount?: number;
  finishBore?: boolean;
  frontFace?: boolean;
  sorting?: boolean;
  spacerOperation?: SpacerOperation;
  setupSeconds?: number;
  vehicleRole?: VehicleRole;
  vehicleKit?: Kit;
}
export type Circuit =
  | { kind: 'pallet'; stops: string[] }
  | { kind: 'rework'; stops: string[]; station: string; limit: number; recoverable: number };
export interface WorkOrder {
  id: string;
  quantity: number;
  release: number;
  due: number;
  priority: number;
  sortDestinations?: Record<string, string>;
  drawing?: Drawing;
  afterOrder?: string;
}
export interface Project {
  version: 1;
  name: string;
  seed: number;
  order: number;
  orders?: WorkOrder[];
  devices: Device[];
  links: [string, string][];
  circuits?: Circuit[];
  autoDispatch?: boolean;
  product?: 'gearbox-spacer' | 'ev-assembly';
}
export type OrderPlan = Pick<Project, 'order' | 'orders'>;
export function sortingCells(p: Project) {
  return p.devices
    .filter((d) => d.kind === 'transfer' && d.sorting)
    .map((station) => {
      const direct = new Set(p.links.filter(([from]) => from === station.id).map(([, to]) => to));
      return { station, lanes: p.devices.filter((d) => direct.has(d.id) && productive(d)) };
    });
}
export function validateSortDestinations(p: Project, orders: WorkOrder[]) {
  const cells = sortingCells(p);
  for (const o of orders)
    for (const [id, lane] of Object.entries(o.sortDestinations ?? {})) {
      if (!cells.some((c) => c.station.id === id && c.lanes.some((d) => d.id === lane)))
        throw Error(o.id + ' 的分拣去向未连接：' + id + ' → ' + lane);
    }
}
export function scheduledOrders(p: OrderPlan): WorkOrder[] {
  return p.orders?.length
    ? p.orders
    : [{ id: 'WO-1', quantity: p.order, priority: 1, release: 0, due: 1800 }];
}
export function transportLinks(p: Project): [string, string][] {
  if (!p.circuits?.length) return p.links;
  const edges = new Map(p.links.map((edge) => [JSON.stringify(edge), edge]));
  for (const { stops } of p.circuits)
    for (let i = 1; i < stops.length; i++) {
      const edge: [string, string] = [stops[i - 1], stops[i]];
      edges.set(JSON.stringify(edge), edge);
    }
  return [...edges.values()];
}
export const usesCirculation = (p: Project) => !!p.circuits?.length || p.devices.some((d) => !!d.palletCount);
export const productive = (d: Device) =>
  !['设施'].includes(specs[d.kind][2]) && !['pallet', 'tote', 'rack'].includes(d.kind);
export const colorFor = (k: Kind) =>
  (
    ({
      transfer: '#657c86',
      agv: '#168d90',
      warehouse: '#3e637f',
      rack: '#3e637f',
      stacker: '#e6a037',
      fence: '#d59b36',
      plc: '#a6afac',
      source: '#54747a',
      sink: '#54747a',
      conveyor: '#465665',
      marking: '#e9ac42',
    }) as Partial<Record<Kind, string>>
  )[k] ?? '#c2c9c7';
export function device(kind: Kind, id: string, x = 0, z = 0, group: string = specs[kind][2]): Device {
  const [name, , , , , , cycle, kw] = specs[kind];
  const s = specs[kind];
  return {
    id,
    kind,
    name,
    group,
    x,
    z,
    yaw: 0,
    scale: 1,
    width: s[3],
    depth: s[4],
    height: s[5],
    color: colorFor(kind),
    material: '喷漆钢',
    cycle,
    kw,
    ...(kind === 'transfer' ? { sorting: true } : {}),
    capacity: kind === 'transfer' ? 1 : kind === 'warehouse' ? 8 : kind === 'conveyor' ? 4 : 2,
    failure: kind === 'cnc' ? 0.014 : 0.001,
    repair: 20,
    quality: kind === 'inspection' ? 0.978 : 1,
    mass: kind === 'cnc' ? 3200 : 100,
    friction: 0.6,
    route:
      kind === 'agv'
        ? [
            [0, 0],
            [3, 0],
            [3, 1.5],
            [0, 1.5],
          ]
        : [],
    section: '直线',
  };
}
export function demo(): Project {
  const entries: [Kind, string, number, number, string][] = [
    ['source', 'IN-01', -7.0, -0.75, '原料与输送'],
    ['conveyor', 'CV-01', -4.55, -0.75, '原料与输送'],
    ['cnc', 'CNC-01', -2.5, -2.43, '柔性加工单元'],
    ['cnc', 'CNC-02', 1.1, -2.43, '柔性加工单元'],
    ['conveyor', 'CV-LINK', -0.7, -0.75, '柔性加工单元'],
    ['conveyor', 'CV-02', 3.15, -0.75, '原料与输送'],
    ['inspection', 'QC-01', 5.325, -0.75, '质量与出库'],
    ['warehouse', 'AS-01', 3.75, 4.25, '质量与出库'],
    ['agv', 'AGV-01', 6.9, -0.75, '质量与出库'],
    ['sink', 'OUT-01', 0.3, 3.1, '质量与出库'],
    ['plc', 'PLC-01', -7.15, -3.6, '厂房设施'],
    ['fence', 'SF-01', -5.5, 1.1, '厂房设施'],
    ['fence', 'SF-02', -3.05, 1.1, '厂房设施'],
    ['frame', 'FR-01', -5, -5.7, '厂房设施'],
    ['frame', 'FR-02', 0.2, -5.7, '厂房设施'],
    ['frame', 'FR-03', 5.4, -5.7, '厂房设施'],
    ['pipe', 'PP-01', -0.2, -5.36, '厂房设施'],
    ['light', 'LT-01', -3.0, -5.38, '厂房设施'],
    ['vent', 'HV-01', 6.6, -5.22, '厂房设施'],
  ];
  const devices = entries.map((args) => device(...args));
  for (const d of devices) {
    if (d.kind === 'conveyor') d.width = 2.7;
    if (d.kind === 'warehouse' || d.kind === 'sink') d.yaw = 180;
    if (d.id === 'CV-LINK') d.width = 2.2;
    if (d.id === 'CNC-01') Object.assign(d, { name: '正面锪平中心', frontFace: true });
    if (d.id === 'CNC-02') Object.assign(d, { name: '内孔精镗中心', finishBore: true });
  }
  devices.find((d) => d.id === 'AGV-01')!.route = [
    [0, 0],
    [0, 1.75],
    [0, 3.85],
  ];
  return {
    version: 1,
    name: '精密加工示范线',
    seed: 609,
    order: 240,
    devices,
    links: [
      ['IN-01', 'CV-01'],
      ['CV-01', 'CNC-01'],
      ['CNC-01', 'CV-LINK'],
      ['CV-LINK', 'CNC-02'],
      ['CNC-02', 'CV-02'],
      ['CV-02', 'QC-01'],
      ['QC-01', 'AGV-01'],
      ['AGV-01', 'AS-01'],
      ['AS-01', 'OUT-01'],
    ],
  };
}
export const copy = <T>(x: T): T => structuredClone(x);
export function closedLoopDemo(): Project {
  const p = demo();
  p.name = '精密加工示范线 · 闭环交付';
  p.order = 20;
  p.autoDispatch = true;
  p.orders = [{ id: 'WO-20', quantity: 20, priority: 1, release: 0, due: 1500 }];
  p.devices[0].palletCount = 6;
  const cart = device('agv', 'AGV-RT', -1.5, 3.1, '空托盘回送');
  cart.name = '托盘与返修回送车';
  cart.route = [
    [0, 0],
    [-7.35, 0],
    [-7.35, -3.85],
  ];
  p.devices.push(cart);
  p.circuits = [
    { kind: 'pallet', stops: ['OUT-01', cart.id, 'IN-01'] },
    {
      kind: 'rework',
      station: 'CNC-02',
      stops: [
        'QC-01',
        'AGV-01',
        'AS-01',
        'OUT-01',
        cart.id,
        'IN-01',
        'CV-01',
        'CNC-01',
        'CV-LINK',
        'CNC-02',
        'CV-02',
        'QC-01',
      ],
      limit: 1,
      recoverable: 0.65,
    },
  ];
  return p;
}
export function sortingDemo(): Project {
  const p = closedLoopDemo(),
    get = (id: string) => p.devices.find((d) => d.id === id)!;
  p.name = '精密加工示范线 · 双线移载';
  p.orders![0].due = 2100;
  Object.assign(get('CV-LINK'), { name: '移载台进料带', x: -1.15, width: 1.3 });
  const belt = (id: string, name: string, x: number, z: number, width: number, group: string) =>
    Object.assign(device('conveyor', id, x, z, group), { name, width });
  const table = (id: string, name: string, x: number, sorting: boolean) =>
    Object.assign(device('transfer', id, x, -0.75, '分流与汇流'), { name, sorting });
  p.devices.push(table('TR-01', '顶升链分流台', 0.2, true), table('TR-02', '出料汇流台', 5.4, false));
  const downstream = p.links.filter(([from]) => ['CV-02', 'QC-01', 'AGV-01', 'AS-01'].includes(from));
  p.links = [
    ['IN-01', 'CV-01'],
    ['CV-01', 'CNC-01'],
    ['CNC-01', 'CV-LINK'],
    ['CV-LINK', 'TR-01'],
    ['TR-02', 'CV-02'],
    ...downstream,
  ];
  for (const [index, line] of ['A', 'B'].entries()) {
    const group = line + ' 线 · 精加工',
      z = -0.75 + (index ? 2 : -2);
    const machine = index ? device('cnc', 'CNC-03') : get('CNC-02');
    Object.assign(machine, {
      x: 2.7,
      z: z - 1.68,
      yaw: 0,
      cycle: 72,
      group,
      name: line + ' 线 · 内孔精镗',
      finishBore: true,
    });
    if (index) p.devices.push(machine);
    const input = belt(line + '-IN', line + ' 线进料', 1.45, z, 1.1, group);
    const out = belt(line + '-OUT', line + ' 线出料', 4.05, z, 1.3, group);
    p.devices.push(input, out);
    p.links.push(['TR-01', input.id], [input.id, machine.id], [machine.id, out.id], [out.id, 'TR-02']);
  }
  const shift = 4.3;
  for (const id of ['CV-02', 'QC-01', 'AGV-01', 'AS-01', 'OUT-01', 'AGV-RT']) get(id).x += shift;
  for (const id of ['AS-01', 'OUT-01', 'AGV-RT']) get(id).z += 4;
  get('AGV-01').route.at(-1)![1] += 4;
  for (const waypoint of get('AGV-RT').route.slice(1)) waypoint[0] -= shift;
  get('AGV-RT').route.at(-1)![1] -= 4;
  Object.assign(get('SF-02'), { x: -5.5, z: 2.4 });
  for (const d of p.devices) if (['frame', 'pipe', 'light', 'vent'].includes(d.kind)) d.z -= 2;
  const rework = p.circuits!.find((c) => c.kind === 'rework')!;
  const at = rework.stops.indexOf('CNC-02');
  rework.stops.splice(at, 1, 'TR-01', 'A-IN', 'CNC-02', 'A-OUT', 'TR-02');
  return p;
}
export function spacerDemo(): Project {
  const p = sortingDemo();
  p.name = '汽车变速器 · 输入轴调整隔圈';
  p.product = 'gearbox-spacer';
  p.orders![0].drawing = 'GS-350';
  const configure = (id: string, settings: Partial<Device>) =>
    Object.assign(p.devices.find((d) => d.id === id)!, settings);
  configure('IN-01', { name: '隔圈毛坯供给站', spacerOperation: 'feed' });
  configure('CNC-01', { name: '基准面定位与预磨', frontFace: false, spacerOperation: 'datum' });
  for (const [i, line] of ['A', 'B'].entries())
    configure('CNC-0' + (i + 2), {
      name: line + ' 线 · 端面精磨',
      finishBore: false,
      spacerOperation: 'grind',
      setupSeconds: 36,
      quality: 0.94,
    });
  configure('CV-02', { name: '清洗与吹干隧道', spacerOperation: 'wash', cycle: 8 });
  configure('QC-01', { name: '接触测厚与隔离站', spacerOperation: 'gauge', cycle: 7 });
  configure('AS-01', { name: '按批次入库' });
  return p;
}
export function validateDrawings(p: Pick<Project, 'product'>, orders: WorkOrder[]) {
  for (const o of orders) {
    if (p.product === 'gearbox-spacer' ? !isDrawing(o.drawing) : o.drawing !== undefined)
      throw Error(o.id + ' 的零件图号与产线不符');
  }
}
export function crossLineDemo(): Project {
  const station = Object.assign(device('transfer', 'TR-01', 0, 0, '移载单元'), { name: '双进双出移载台' });
  const p: Project = {
    version: 1,
    name: '双来料移载示范线',
    seed: 609,
    order: 12,
    autoDispatch: true,
    devices: [station],
    links: [],
    orders: [],
  };
  for (const [i, line] of ['A', 'B'].entries()) {
    const suffix = '0' + (i + 1),
      group = line + ' 线',
      z = i ? 2 : -2;
    const add = (kind: Kind, id: string, x: number) => {
      const d = device(kind, id + suffix, x, z, group);
      d.name = group + ' · ' + d.name;
      if (kind === 'conveyor') d.width = 3;
      p.devices.push(d);
      return d.id;
    };
    const input = add('source', 'IN-', -4.8),
      feed = add('conveyor', 'FEED-', -2.2),
      out = add('conveyor', 'LANE-', 2.2);
    const qc = add('inspection', 'QC-', 4.525),
      sink = add('sink', 'OUT-', 6.4);
    p.links.push([input, feed], [feed, station.id], [station.id, out], [out, qc], [qc, sink]);
    p.orders!.push({
      id: 'WO-' + line,
      quantity: 6,
      release: i * 12,
      due: 500,
      priority: i + 1,
      sortDestinations: { [station.id]: out },
    });
  }
  return p;
}
const bounded = (n: unknown, lo: number, hi: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
export function orderTotal(orders: WorkOrder[]) {
  if (!Array.isArray(orders) || !orders.length || orders.length > 128) throw Error('请保留 1 至 128 张工单');
  let total = 0;
  const ids = new Set<string>();
  for (const o of orders) {
    if (!o || typeof o.id !== 'string' || !/^[\p{L}\p{N}_-]{1,50}$/u.test(o.id))
      throw Error('工单号可用 1 至 50 个汉字、字母、数字、下划线或短横线');
    if (ids.has(o.id)) throw Error('工单号重复：' + o.id);
    ids.add(o.id);
    if (
      o.sortDestinations !== undefined &&
      (!o.sortDestinations ||
        typeof o.sortDestinations !== 'object' ||
        Array.isArray(o.sortDestinations) ||
        Object.entries(o.sortDestinations).some(
          ([k, v]) => !/^[\w-]{1,70}$/.test(k) || typeof v !== 'string' || !/^[\w-]{1,70}$/.test(v),
        ))
    )
      throw Error(o.id + ' 的分拣设置无效');
    if (!Number.isInteger(o.quantity) || !bounded(o.quantity, 1, 1000000))
      throw Error(o.id + ' 的目标数量须为 1 至 100 万之间的整数');
    if (!bounded(o.priority, 0, 10)) throw Error(o.id + ' 的优先级应在 0 至 10 之间');
    if (!bounded(o.release, 0, 100000000) || !bounded(o.due, o.release, 100000000))
      throw Error(o.id + ' 的投料时间和交期须在 0 至 1 亿秒内，交期应等于或晚于投料时间');
    total += o.quantity;
  }
  const byId = new Map(orders.map((o) => [o.id, o]));
  for (const o of orders) {
    const seen = new Set([o.id]);
    let parent = o.afterOrder;
    while (parent !== undefined) {
      if (!byId.has(parent) || seen.has(parent)) throw Error(o.id + ' 的前置工单不存在或循环依赖');
      seen.add(parent);
      parent = byId.get(parent)!.afterOrder;
    }
  }
  if (total > 1000000) throw Error('所有工单合计最多 100 万件');
  return total;
}
export function parseProject(text: string): Project {
  const p = JSON.parse(text) as Project;
  if (
    !p ||
    p.version !== 1 ||
    typeof p.name !== 'string' ||
    !Array.isArray(p.devices) ||
    p.devices.length > 450 ||
    !Array.isArray(p.links) ||
    p.links.length > 3000 ||
    !bounded(p.seed, 0, 4294967295) ||
    !Number.isInteger(p.seed) ||
    !bounded(p.order, 1, 1000000) ||
    !Number.isInteger(p.order)
  )
    throw Error('无效的项目、随机种子或订单');
  if (upgradeTransferProject(p)) return parseProject(JSON.stringify(p));
  if (p.product !== undefined && !['gearbox-spacer', 'ev-assembly'].includes(p.product))
    throw Error('未知的产品系列');
  if (p.product && !p.orders?.length) throw Error('该产线需要生产工单');
  const ids = new Set<string>();
  if (p.autoDispatch !== undefined && typeof p.autoDispatch !== 'boolean') throw Error('自动调度设置无效');
  if (p.orders !== undefined) {
    if (!Array.isArray(p.orders)) throw Error('工单列表无效');
    if (p.orders.length && orderTotal(p.orders) !== p.order) throw Error('各工单数量之和需要与订单总数一致');
    validateDrawings(p, p.orders);
  }
  for (const item of p.devices) {
    if (
      !item ||
      !Object.hasOwn(specs, item.kind) ||
      typeof item.id !== 'string' ||
      !/^[\w-]{1,70}$/.test(item.id) ||
      ['__proto__', 'prototype', 'constructor'].includes(item.id) ||
      ids.has(item.id)
    )
      throw Error('设备类别或编号无效');
    ids.add(item.id);
    const d = Object.assign(device(item.kind, item.id), item);
    if (
      typeof d.name !== 'string' ||
      typeof d.group !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(d.color) ||
      !['喷漆钢', '铝合金', '不锈钢'].includes(d.material) ||
      !['直线', '转弯', '倾斜', '分流', '汇流'].includes(d.section)
    )
      throw Error('设备属性无效');
    for (const [key, min, max] of [
      ['x', -500, 500],
      ['z', -500, 500],
      ['yaw', -3600, 3600],
      ['scale', 0.1, 10],
      ['width', 0.05, 50],
      ['depth', 0.04, 50],
      ['height', 0.005, 50],
      ['cycle', 1, 3600],
      ['capacity', 1, 100],
      ['kw', 0, 2000],
      ['failure', 0, 1],
      ['repair', 1, 3600],
      ['quality', 0, 1],
      ['mass', 0.01, 50000],
      ['friction', 0, 2],
    ] as const)
      if (!bounded(d[key], min, max)) throw Error(d.id + ' 参数超出范围 ' + key);
    if (
      !Number.isInteger(d.capacity) ||
      !Array.isArray(d.route) ||
      d.route.length > 128 ||
      d.route.some((q) => !Array.isArray(q) || q.length !== 2 || q.some((n) => !bounded(n, -500, 500)))
    )
      throw Error('轨迹或缓冲区无效');
    const equipment: Record<SpacerOperation, Kind> = {
      feed: 'source',
      datum: 'cnc',
      grind: 'cnc',
      wash: 'conveyor',
      gauge: 'inspection',
    };
    if (
      d.spacerOperation !== undefined &&
      (p.product !== 'gearbox-spacer' ||
        !Object.hasOwn(equipment, d.spacerOperation) ||
        equipment[d.spacerOperation] !== d.kind)
    )
      throw Error(d.id + ' 的隔圈工序与设备不符');
    if (
      d.vehicleRole !== undefined &&
      (p.product !== 'ev-assembly' ||
        !Object.hasOwn(stageNames, d.vehicleRole) ||
        roleKind(d.vehicleRole) !== d.kind)
    )
      throw Error(d.id + ' 的整车工序与设备不符');
    if (isFeeder(d) ? !isKit(d.vehicleKit) : d.vehicleKit !== undefined)
      throw Error(d.id + ' 的配套模块无效');
    if (d.vehicleRole) d.capacity = 1;
    if (d.spacerOperation === 'wash' && d.section !== '直线') throw Error(d.id + ' 清洗隧道需要直线辊道');
    if (
      d.setupSeconds !== undefined &&
      (d.spacerOperation !== 'grind' ||
        !Number.isInteger(d.setupSeconds) ||
        !bounded(d.setupSeconds, 1, 3600))
    )
      throw Error(d.id + ' 的换型时间无效');
    if (d.kind === 'transfer') d.capacity = 1;
    Object.assign(item, d);
    for (const key of ['joints', 'travel', 'robotTended', 'backFace']) Reflect.deleteProperty(item, key);
    if (d.sorting !== undefined && (d.kind !== 'transfer' || typeof d.sorting !== 'boolean'))
      throw Error('分拣模式仅适用于顶升移载台');
    for (const flag of [d.frontFace, d.finishBore])
      if (flag !== undefined && (typeof flag !== 'boolean' || d.kind !== 'cnc'))
        throw Error('加工工序需要数控机床');
    if (
      d.palletCount !== undefined &&
      (d.kind !== 'source' || !Number.isInteger(d.palletCount) || !bounded(d.palletCount, 0, 64))
    )
      throw Error('供给站的周转托盘数须为 0 至 64 的整数');
  }
  const edges = new Set<string>();
  for (const pair of p.links) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair[0] === pair[1] ||
      pair.some((id) => !ids.has(id)) ||
      edges.has(JSON.stringify(pair))
    )
      throw Error('工艺连接无效');
    edges.add(JSON.stringify(pair));
  }
  validateSortDestinations(p, p.orders ?? []);
  if (p.circuits !== undefined) {
    if (!Array.isArray(p.circuits) || p.circuits.length > 128) throw Error('回路配置无效');
    const unique = new Set<string>();
    const devices = new Map(p.devices.map((d) => [d.id, d]));
    for (const c of p.circuits) {
      if (
        !c ||
        !Array.isArray(c.stops) ||
        c.stops.length < 2 ||
        c.stops.length > 64 ||
        c.stops.some((id, i) => !devices.has(id) || !productive(devices.get(id)!) || id === c.stops[i - 1])
      )
        throw Error('回路必须经过工程内实际存在的工位');
      const first = devices.get(c.stops[0])!,
        last = devices.get(c.stops.at(-1)!)!;
      const via = c.stops.slice(1, -1).map((id) => devices.get(id)!);
      if (c.kind === 'pallet') {
        if (first.kind !== 'sink' || last.kind !== 'source') throw Error('空盘回路应从出口通往供给站');
        if (via.some((d) => !['conveyor', 'agv', 'transfer', 'stacker', 'warehouse'].includes(d.kind)))
          throw Error('空盘须沿输送或搬运设备回到供给站');
      } else if (c.kind === 'rework') {
        if (
          first.kind !== 'inspection' ||
          first !== last ||
          via.some((d) => d.kind === 'inspection') ||
          !via.some((d) => d.id === c.station && ['cnc', 'assembly', 'injection'].includes(d.kind)) ||
          !Number.isInteger(c.limit) ||
          !bounded(c.limit, 1, 8) ||
          !bounded(c.recoverable, 0, 1)
        )
          throw Error('返修路段须经过加工工位，最后返回原质检站；检查返修次数和可修比例');
      } else throw Error('未知的回路类型');
      const key = JSON.stringify([c.kind, first.id, last.id]);
      if (unique.has(key)) throw Error('回路起终点重复');
      unique.add(key);
    }
  }
  return p;
}
export function rng(seed: number) {
  return (Math.imul(seed, 1664525) + 1013904223) >>> 0;
}
export function randomProject(seed: number): Project {
  const p = demo();
  p.seed = seed;
  p.order = 700;
  let r = seed;
  const u = () => {
    r = rng(r);
    return r / 4294967296;
  };
  // Randomize the cell as a rigid layout so connected transfer decks remain in register.
  const yaw = (u() - 0.5) * 32,
    theta = (yaw * Math.PI) / 180,
    c = Math.cos(theta),
    sn = Math.sin(theta);
  const dx = (u() - 0.5) * 1.8,
    dz = (u() - 0.5) * 1.8,
    scale = 0.94 + 0.12 * u();
  for (const d of p.devices) {
    const { x, z } = d;
    d.x = dx + scale * (x * c + z * sn);
    d.z = dz + scale * (-x * sn + z * c);
    d.yaw += yaw;
    d.scale *= scale;
    d.route = d.route.map(([a, b]) => [a * scale, b * scale]);
    d.cycle = Math.max(1, Math.round(d.cycle * (0.66 + 0.78 * u())));
    if (d.kind !== 'transfer') d.capacity += Math.floor(u() * 3);
    d.failure *= u() * 2.2;
    d.quality = Math.max(0.86, d.quality - (d.kind === 'inspection' ? u() * 0.05 : 0));
    d.material = u() > 0.78 ? '铝合金' : '喷漆钢';
  }
  return p;
}
