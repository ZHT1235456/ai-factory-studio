import type { Layout } from '../../../simulation-core/layout';
import { snapInput } from '../../../simulation-core/ports';
import { create } from 'zustand';
import {
  copy,
  closedLoopDemo,
  device,
  parseProject,
  specs,
  type Project,
  type Kind,
  type Device,
} from '../../../simulation-core/project';
import type { Snapshot, Factory, Action } from '../../../simulation-core/engine';
import type { compareDispatch } from '../../../simulation-core/dispatch';
export type CameraMode = '正交' | '透视' | '俯视' | '第一人称';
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
  comparing: boolean;
}
export const worker = new Worker(new URL('../simulation/worker.ts', import.meta.url), { type: 'module' });
let revision = 0;
export function send(type: string, props: Record<string, unknown> = {}) {
  if (type === 'auto' || type === 'action') {
    const enabled = type === 'auto' && !!props.enabled;
    const p = get().p;
    if (!!p.autoDispatch !== enabled) set({ p: { ...p, autoDispatch: enabled }, dirty: true });
  }
  if (type === 'load') {
    revision++;
    set({
      upcoming: null,
      outlook: null,
      fraction: 0,
      layout: null,
      layoutContext: [],
      sim: null,
      metrics: null,
      comparison: null,
      comparing: false,
      playing: false,
    });
  }
  worker.postMessage({ type, revision, ...props });
}
const initial = closedLoopDemo();
export const useStudio = create<State>(() => ({
  p: initial,
  selected: ['CNC-01'],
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
  if (!stack.length) return;
  const p = stack.at(-1)!;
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
export function adopt(p: Project, path = '', dirty = false, warm = 0) {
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
  send('load', { project: p, warm });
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
  change((p) => {
    id = newId(p, kind);
    const d = device(kind, id, x, z);
    if (get().ports) snapInput(p, d, [id]);
    p.devices.push(d);
  });
  set({ selected: [id] });
}
export function duplicate() {
  const s = get();
  const ids: string[] = [];
  change((p) => {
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
  });
  set({ selected: ids });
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
      speed: m.speed,
      times: m.times,
      lanes: m.lanes,
      series: m.series,
      obs: m.observations,
      loopObservation: m.loopObservation,
      modelName: m.modelName,
      outlook: m.outlook,
      previous: m.previous,
    });
  if (m.type === 'comparison') set({ comparison: m.results, comparing: false });
  if (m.type === 'error') {
    set({ comparing: false });
    notify(m.message);
  }
  if (m.type === 'future')
    set({
      branches: m.branches,
      latency: m.latency,
      forecastTime: m.timestamp,
      uncertainty: m.uncertainty,
    });
};
send('load', { project: initial, warm: 180 });
