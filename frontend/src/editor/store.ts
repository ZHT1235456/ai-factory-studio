import type { Layout } from '../../../simulation-core/layout';
import { vehicleDemo } from '../../../simulation-core/vehicleProject';
import type { CarOutlook } from '../../../simulation-core/vehicleForecast';
import type { compareVehicles } from '../../../simulation-core/vehicleTrial';
import { snapInput } from '../../../simulation-core/ports';
import { create } from 'zustand';
import {
  copy,
  sortingCells,
  device,
  parseProject,
  scheduledOrders,
  specs,
  type Project,
  type Kind,
  type Device,
  type WorkOrder,
  type OrderPlan,
} from '../../../simulation-core/project';
import type { Snapshot, Factory, Action } from '../../../simulation-core/engine';
import type { compareDispatch } from '../../../simulation-core/dispatch';
import type { compareSorting } from '../../../simulation-core/sortingTrial';
import type { compareSpacerRush } from '../../../simulation-core/spacerTrial';
import type { SpacerOutlook } from '../../../simulation-core/spacerForecast';
export type CameraMode = '正交' | '透视' | '俯视' | '第一人称';
type OrderIntent = 'run' | 'step' | 'edit';
export interface Branch {
  name: string;
  actions: Action[];
  pred: number[][];
  truth: number[][];
  inference: number;
  good: number;
  verified: number;
  energy: number;
}
export interface State {
  p: Project;
  selected: string[];
  dirty: boolean;
  path: string;
  past: Project[];
  next: Project[];
  sim: Snapshot | null;
  upcoming: Snapshot | null;
  fraction: number;
  layout: Layout | null;
  layoutContext: number[];
  guide: boolean;
  projectSession: number;
  metrics: ReturnType<Factory['metrics']> | null;
  playing: boolean;
  orderConfirmed: boolean;
  settled: boolean;
  orderIntent: OrderIntent;
  orderPending: boolean;
  orderError: string;
  speed: number;
  times: number[];
  series: number[][];
  lanes: Record<string, string[]>;
  obs: number[];
  outlook: number[][] | null;
  previous: number[];
  mode: '仿真' | '世界模型' | 'AI 规划';
  tool: 'select' | 'move' | 'rotate' | 'scale' | 'link';
  camera: CameraMode;
  focus: number;
  grid: boolean;
  ports: boolean;
  cut: boolean;
  quality: '高' | '中' | '低';
  collisions: string[];
  toast: string;
  branches: Branch[];
  forecastTime: number;
  latency: number;
  uncertainty: number;
  fullView: boolean;
  panel: 'tree' | 'library' | 'flow';
  dialog: string;
  showPaths: boolean;
  modelReady: boolean;
  modelName: string;
  loopObservation: number[];
  comparison: ReturnType<typeof compareDispatch> | null;
  sortingComparison: ReturnType<typeof compareSorting> | null;
  spacerComparison: ReturnType<typeof compareSpacerRush> | null;
  spacerOutlook: SpacerOutlook | null;
  carOutlook: CarOutlook | null;
  vehicleComparison: ReturnType<typeof compareVehicles> | null;
  traceId: number | null;
  comparing: boolean;
}
export const worker = new Worker(new URL('../simulation/worker.ts', import.meta.url), { type: 'module' });
let revision = 0;
let forecastEpoch = 0;
let orderRequest = 0;
let pendingOrders: { id: number; history?: 'undo' | 'redo' } | undefined;
export function openOrders(intent?: OrderIntent) {
  const s = get();
  set({
    dialog: 'orders',
    orderIntent: intent ?? (!s.orderConfirmed || s.settled ? 'run' : 'edit'),
    orderError: '',
  });
}
export function submitOrders(orders: WorkOrder[], intent: OrderIntent, history?: 'undo' | 'redo') {
  if (pendingOrders) return;
  pendingOrders = { id: ++orderRequest, history };
  set({ orderPending: true, orderError: '' });
  send('reviseOrders', { request: pendingOrders.id, orders, intent });
}
export function send(type: string, props: Record<string, unknown> = {}) {
  if ((type === 'play' || type === 'step') && (!get().orderConfirmed || get().settled)) {
    openOrders(type === 'step' ? 'step' : 'run');
    return;
  }
  if (['load', 'reset', 'seek', 'step', 'play', 'reviseOrders', 'fault', 'repair', 'auto', 'action',
    'stopStation', 'inspectNext', 'weights'].includes(type)) {
    forecastEpoch++;
    if (get().vehicleComparison) set({ vehicleComparison: null });
    if (get().spacerComparison?.live) set({ spacerComparison: null });
    if (get().branches.length) set({ branches: [] });
  }
  if (type === 'auto' || type === 'action') {
    const enabled = type === 'auto' && !!props.enabled;
    const p = get().p;
    if (!!p.autoDispatch !== enabled) set({ p: { ...p, autoDispatch: enabled }, dirty: true });
  }
  if (type === 'load') {
    revision++;
    pendingOrders = undefined;
    set({
      upcoming: null,
      outlook: null,
      fraction: 0,
      layout: null,
      layoutContext: [],
      sim: null,
      metrics: null,
      times: [],
      lanes: {},
      series: [],
      obs: [],
      loopObservation: [],
      previous: [],
      comparison: null,
      sortingComparison: null,
      spacerComparison: null,
      spacerOutlook: null,
      carOutlook: null,
      vehicleComparison: null,
      traceId: null,
      comparing: false,
      playing: false,
      orderConfirmed: false,
      settled: false,
      orderPending: false,
      orderError: '',
    });
  }
  worker.postMessage({ type, revision, forecastEpoch, ...props });
}
const initial = vehicleDemo();
export const useStudio = create<State>(() => ({
  p: initial,
  selected: ['GA-050'],
  dirty: false,
  path: '',
  past: [],
  next: [],
  sim: null,
  upcoming: null,
  fraction: 0,
  layout: null,
  layoutContext: [],
  projectSession: 0,
  guide: false,
  metrics: null,
  playing: false,
  orderConfirmed: false,
  settled: false,
  orderIntent: 'run',
  orderPending: false,
  orderError: '',
  speed: 1,
  times: [],
  lanes: {},
  series: [],
  obs: [],
  outlook: null,
  previous: [],
  mode: '仿真',
  tool: 'select',
  camera: '正交',
  focus: 0,
  grid: true,
  ports: false,
  cut: false,
  quality: '中',
  collisions: [],
  toast: '',
  branches: [],
  forecastTime: 0,
  latency: 0,
  uncertainty: 0,
  fullView: false,
  panel: 'tree',
  dialog: '',
  showPaths: false,
  modelReady: false,
  modelName: 'circulation-v4-cpu',
  comparison: null,
  sortingComparison: null,
  spacerComparison: null,
  spacerOutlook: null,
  carOutlook: null,
  vehicleComparison: null,
  traceId: null,
  comparing: false,
  loopObservation: [],
}));
export const set = useStudio.setState,
  get = useStudio.getState;
let toastTimer: ReturnType<typeof setTimeout>;
export function notify(toast: string) {
  set({ toast });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => set({ toast: '' }), 3600);
}
export function change(fn: (p: Project) => void) {
  const s = get(),
    p = copy(s.p);
  try {
    fn(p);
    // Removing a lane or its connection also removes that destination from the order form.
    const cells = sortingCells(p);
    for (const order of p.orders ?? []) {
      for (const [id, to] of Object.entries(order.sortDestinations ?? {}))
        if (!cells.some((c) => c.station.id === id && c.lanes.some((l) => l.id === to))) {
          delete order.sortDestinations![id];
          notify(order.id + ' 已移除 ' + id + ' 的指定去向，恢复自动分拣');
        }
      if (order.sortDestinations && !Object.keys(order.sortDestinations).length)
        delete order.sortDestinations;
    }
    parseProject(JSON.stringify(p));
  } catch (e) {
    notify(String(e));
    return false;
  }
  if (JSON.stringify(p) === JSON.stringify(s.p)) return true;
  set({
    p,
    past: [...s.past.slice(-49), s.p],
    next: [],
    dirty: true,
    branches: [],
    selected: s.selected.filter((id) => p.devices.some((d) => d.id === id)),
  });
  send('load', { project: p, keep: true });
  return true;
}
export function undo(redo = false) {
  const s = get(),
    stack = redo ? s.next : s.past;
  if (!stack.length || pendingOrders) return;
  const p = stack.at(-1)!;
  if (
    p.devices === s.p.devices &&
    p.links === s.p.links &&
    p.circuits === s.p.circuits &&
    p.name === s.p.name &&
    p.seed === s.p.seed
  ) {
    submitOrders(scheduledOrders(p), 'edit', redo ? 'redo' : 'undo');
    return;
  }
  set({
    p,
    dirty: true,
    branches: [],
    past: redo ? [...s.past, s.p] : s.past.slice(0, -1),
    next: redo ? s.next.slice(0, -1) : [...s.next, s.p],
    selected: s.selected.filter((id) => p.devices.some((d) => d.id === id)),
  });
  send('load', { project: p, keep: true });
}
export function adopt(p: Project, path = '', dirty = false) {
  set({
    p,
    projectSession: get().projectSession + 1,
    guide: false,
    path,
    dirty,
    past: [],
    next: [],
    branches: [],
    selected: p.devices[0] ? [p.devices[0].id] : [],
  });
  send('load', { project: p });
}
export function updateDevice(id: string, patch: Partial<Device>) {
  change((p) => Object.assign(p.devices.find((d) => d.id === id)!, patch));
}
function newId(p: Project, k: Kind) {
  let i = 1;
  while (p.devices.some((d) => d.id === specs[k][1] + '-' + String(i).padStart(2, '0'))) i++;
  return specs[k][1] + '-' + String(i).padStart(2, '0');
}
export function add(kind: Kind, x = 0, z = 2) {
  let id = '';
  const added = change((p) => {
    id = newId(p, kind);
    const d = device(kind, id, x, z);
    if (get().ports) snapInput(p, d, [id]);
    p.devices.push(d);
  });
  if (added) set({ selected: [id] });
}
export function duplicate() {
  const s = get();
  const ids: string[] = [];
  const duplicated = change((p) => {
    const map = new Map<string, string>();
    for (const id of s.selected) {
      const d = p.devices.find((o) => o.id === id);
      if (d) {
        const n = newId(p, d.kind);
        map.set(id, n);
        p.devices.push({ ...copy(d), id: n, x: d.x + 0.7, z: d.z + 0.7 });
        ids.push(n);
      }
    }
    const e = p.links
      .filter(([a, b]) => map.has(a) && map.has(b))
      .map(([a, b]) => [map.get(a)!, map.get(b)!] as [string, string]);
    p.links.push(...e);
    for (const order of p.orders ?? [])
      for (const [id, to] of Object.entries(order.sortDestinations ?? {}))
        if (map.has(id) && map.has(to)) order.sortDestinations![map.get(id)!] = map.get(to)!;
    for (const c of s.p.circuits ?? []) {
      if (!c.stops.every((id) => map.has(id))) continue;
      const stops = c.stops.map((id) => map.get(id)!);
      p.circuits!.push(c.kind === 'rework' ? { ...c, stops, station: map.get(c.station)! } : { ...c, stops });
    }
  });
  if (duplicated) set({ selected: ids });
}
export function removeSelected() {
  const ids = get().selected;
  change((p) => {
    p.devices = p.devices.filter((d) => !ids.includes(d.id));
    p.links = p.links.filter(([a, b]) => !ids.includes(a) && !ids.includes(b));
    if (p.circuits) p.circuits = p.circuits.filter((c) => !c.stops.some((id) => ids.includes(id)));
  });
}
export function connect(a: string, b: string) {
  if (a === b) return;
  change((p) => {
    if (!p.links.some((l) => l[0] === a && l[1] === b)) p.links.push([a, b]);
  });
}
export function pick(id: string, multi = false) {
  const s = get();
  if (s.tool === 'link' && s.selected.length === 1 && s.selected[0] !== id) {
    connect(s.selected[0], id);
    notify('已连接 ' + s.selected[0] + ' → ' + id);
  }
  set({
    selected: multi
      ? s.selected.includes(id)
        ? s.selected.filter((x) => x !== id)
        : [...s.selected, id]
      : [id],
  });
}
function syncOrderPlan(plan: OrderPlan & Pick<Project, 'autoDispatch'>, request?: number): Partial<State> {
  const s = get();
  const changed = s.p.order !== plan.order || s.p.autoDispatch !== plan.autoDispatch ||
    JSON.stringify(s.p.orders) !== JSON.stringify(plan.orders);
  const patch: Partial<State> = changed
    ? { p: { ...s.p, ...plan }, dirty: true, branches: [], comparison: null }
    : {};
  if (request === undefined || request !== pendingOrders?.id) return patch;
  const { history } = pendingOrders;
  pendingOrders = undefined;
  if (history === 'undo') {
    patch.past = s.past.slice(0, -1);
    patch.next = [...s.next, s.p];
  } else if (history === 'redo') {
    patch.past = [...s.past, s.p];
    patch.next = s.next.slice(0, -1);
  } else {
    if (changed) {
      patch.past = [...s.past.slice(-49), s.p];
      patch.next = [];
    }
    if (s.dialog === 'orders' || s.dialog === 'circulation') patch.dialog = '';
  }
  return { ...patch, orderPending: false, orderError: '' };
}
worker.onmessage = (e) => {
  const m = e.data;
  if (m.revision !== undefined && m.revision !== revision) return;
  if (m.type === 'layout') set({ layout: m.layout, layoutContext: m.context, upcoming: null, fraction: 0 });
  if (m.type === 'notice') notify(m.message);
  if (m.type === 'state')
    set({
      sim: m.state,
      upcoming: m.upcoming,
      fraction: m.fraction,
      metrics: m.metrics,
      playing: m.playing,
      settled: m.settled,
      orderConfirmed: m.orderConfirmed,
      speed: m.speed,
      times: m.times,
      lanes: m.lanes,
      series: m.series,
      obs: m.observations,
      loopObservation: m.loopObservation,
      modelName: m.modelName,
      outlook: m.outlook,
      spacerOutlook: m.spacerOutlook,
      carOutlook: m.carOutlook,
      ...(get().vehicleComparison?.at !== m.state.t ? { vehicleComparison: null } : {}),
      previous: m.previous,
      ...(get().branches.length && get().forecastTime !== m.state.t ? { branches: [] } : {}),
      ...(m.orderUpdate ? syncOrderPlan(m.orderUpdate.plan, m.orderUpdate.request) : {}),
    });
  if (m.type === 'comparison') set({ comparison: m.results, comparing: false });
  if (m.type === 'vehicleComparison') set({ vehicleComparison: m.result, comparing: false });
  if (m.type === 'sortingComparison') set({ sortingComparison: m.results, comparing: false });
  if (m.type === 'spacerComparison') set({ spacerComparison: m.results, comparing: false });
  if (m.type === 'orderError' && pendingOrders?.id === m.request) {
    pendingOrders = undefined;
    set({ orderError: m.message, orderPending: false });
    if (get().dialog !== 'orders') notify(m.message);
  }
  if (m.type === 'error') {
    set({ comparing: false });
    notify(m.message);
  }
  if (m.type === 'future' && m.forecastEpoch === forecastEpoch)
    set({
      branches: m.branches,
      latency: m.latency,
      forecastTime: m.timestamp,
      uncertainty: m.uncertainty,
    });
};
send('load', { project: initial });
