import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { send, notify, useStudio } from '../editor/store';
import savedReport from '../../../experiments/topology-v3-cpu/metrics.json';
import loopReport from '../../../experiments/circulation-v4-cpu/metrics.json';
interface GPU {
  index: number;
  name: string;
  used: number;
  total: number;
  util: number;
  idle: boolean;
}
interface Job {
  id: string;
  state: string;
  progress?: { model: string; epoch: number; epochs: number; train: number; validation: number };
}
export interface Remote {
  server: string;
  gpus: GPU[];
  runs: string[];
  datasets: string[];
  jobs: Job[];
}
export const useLab = create<{
  url: string;
  token: string;
  connected: boolean;
  status: Remote | null;
  label: string;
  model: string;
  report: typeof savedReport | typeof loopReport;
}>(() => ({
  url: 'http://127.0.0.1:18609',
  token: '',
  connected: false,
  status: null,
  label: '离线',
  model: 'topology-v3-cpu',
  report: savedReport,
}));
let socket: WebSocket | undefined,
  serial = 0;
export async function request(path: string, body?: unknown, signal?: AbortSignal) {
  const { url, token } = useLab.getState();
  const timeout = AbortSignal.timeout(path.includes('predict') ? 20000 : 10000);
  const r = await fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!r.ok) {
    const msg = await r.json().catch(() => ({}));
    throw Error(String(msg.detail ?? r.status));
  }
  return r.json();
}
export async function disconnect() {
  serial++;
  socket?.close();
  socket = undefined;
  useLab.setState({ connected: false, status: null, label: '离线', token: '' });
  await invoke('disconnect_lab').catch(() => {});
}
export async function connect(url: string, token: string, alias?: string) {
  const id = ++serial;
  socket?.close();
  useLab.setState({ label: '连接中', connected: false, status: null });
  try {
    if (alias) {
      const v = await invoke<{ url: string; token: string }>('connect_lab', { alias });
      url = v.url;
      token = v.token;
    }
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password)
      throw Error('地址应为本机 SSH 转发端口');
    useLab.setState({ url: parsed.origin, token });
    const data = await request('/v1/status');
    if (id !== serial) return;
    useLab.setState({ connected: true, status: data, label: '已连接' });
    const ws = new WebSocket(parsed.origin.replace('http:', 'ws:') + '/v1/events');
    socket = ws;
    ws.onopen = () => ws.send(JSON.stringify({ token }));
    ws.onmessage = (e) => {
      if (id === serial) useLab.setState({ status: JSON.parse(e.data), connected: true, label: '已连接' });
    };
    ws.onclose = () => {
      if (id === serial) useLab.setState({ connected: false, label: '连接中断', status: null });
    };
  } catch (e) {
    if (id === serial) useLab.setState({ connected: false, label: '连接失败', status: null });
    notify(String(e));
  }
}
export async function loadModel(run: string) {
  const res = await request('/v1/models/' + encodeURIComponent(run));
  send('weights', { weights: res.weights, name: run });
  useLab.setState({ model: run, report: res.metrics });
  notify('已加载检查点 ' + run);
}
export function initModel() {
  const select = (name: string) => {
    if (name === 'topology-v3-cpu' || name === 'circulation-v4-cpu')
      useLab.setState({ model: name, report: name === 'topology-v3-cpu' ? savedReport : loopReport });
  };
  select(useStudio.getState().modelName);
  return useStudio.subscribe((next, prev) => {
    if (next.modelName !== prev.modelName) select(next.modelName);
  });
}
