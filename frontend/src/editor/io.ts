import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { demo, parseProject, type Project } from '../../../simulation-core/project';
import { vehicleDemo } from '../../../simulation-core/vehicleProject';
import { adopt, get, set, notify, worker } from './store';
export const desktop = isTauri();
const key = 'factory-studio-recovery-v1';
export async function exportText(content: string, kind: 'json' | 'jsonl' | 'csv', name = 'factory-data') {
  if (desktop) return invoke<boolean>('export_data', { content, kind });
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' })),
    a = document.createElement('a');
  a.href = url;
  a.download = name + '.' + kind;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
worker.addEventListener('message', (e) => {
  if (e.data.type === 'download')
    exportText(e.data.content, 'jsonl', 'factory-transitions')
      .then((ok) => {
        if (ok) notify('已导出 ' + e.data.rows + ' 个转移样本');
      })
      .catch((e) => notify(String(e)));
});
export async function save(as = false) {
  try {
    const p = get().p,
      text = JSON.stringify(p, null, 2);
    if (desktop) {
      const path = await invoke<string | null>('save_project', { content: text, saveAs: as });
      if (!path) return false;
      set({ path, dirty: get().p !== p });
    } else {
      await exportText(text, 'json', p.name);
      set({ dirty: get().p !== p });
    }
    await stash();
    notify('项目已保存');
    return true;
  } catch (e) {
    notify(String(e));
    return false;
  }
}
let pending: (() => void) | null = null;
export function guard(next: () => void) {
  if (get().dirty) {
    pending = next;
    set({ dialog: 'unsaved' });
  } else next();
}
export async function resolveGuard(choice: 'save' | 'discard' | 'cancel') {
  const act = pending;
  if (!act) return;
  if (choice === 'save' && (!(await save()) || get().dirty || pending !== act)) return;
  pending = null;
  set({ dialog: '' });
  if (choice !== 'cancel') await act();
}
let recoveryWrite = Promise.resolve();
function writeRecovery(data: string) {
  const write = recoveryWrite.then(async () => {
    if (desktop) await invoke('recovery', { content: data });
    else localStorage.setItem(key, data);
  });
  recoveryWrite = write.catch(() => {});
  return write;
}
export function stash() {
  const s = get();
  return writeRecovery(JSON.stringify({ dirty: s.dirty, p: s.p, path: s.path }));
}
export async function recover(automatic = false) {
  try {
    const raw = desktop
      ? await invoke<string | null>('recovery', { content: null })
      : localStorage.getItem(key);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (automatic) {
      if (data.dirty) set({ dialog: 'recover' });
      return !!data.dirty;
    }
    const p = parseProject(JSON.stringify(data.p));
    if (get().dirty && JSON.stringify(get().p) === JSON.stringify(p)) {
      set({ dialog: '' });
      notify('当前项目已与自动保存的内容一致');
      return true;
    }
    guard(async () => {
      try {
        if (desktop) await invoke('detach_project');
        adopt(p, '', true);
        set({ dialog: '' });
        await stash();
        notify('已恢复自动保存的项目');
      } catch (e) {
        notify(String(e));
      }
    });
    return true;
  } catch (e) {
    notify(String(e));
    return false;
  }
}
export const newProject = (empty = false, practice = false, template?: Project) =>
  guard(async () => {
    if (desktop) await invoke('detach_project');
    const p = template ?? (empty ? demo() : vehicleDemo());
    if (empty) {
      p.devices = [];
      p.links = [];
      p.name = practice ? '第一条输送线' : '新建工厂';
      if (practice) p.order = 6;
    }
    adopt(p, '', true);
    set(
      practice
        ? {
            dialog: '',
            guide: true,
            panel: 'library',
            mode: '仿真',
            tool: 'select',
            fullView: false,
            ports: false,
            showPaths: true,
          }
        : { dialog: '' },
    );
    if (practice) worker.postMessage({ type: 'speed', value: 1 });
  });
export function open(index?: number) {
  guard(async () => {
    try {
      if (desktop) {
        const r = await invoke<{ path: string; content: string } | null>('open_project', {
          index: index ?? null,
        });
        if (!r) return;
        const p = parseProject(r.content);
        await invoke('accept_open');
        adopt(p, r.path);
        await stash();
      } else {
        const el = document.createElement('input');
        el.type = 'file';
        el.accept = '.json,.aifactory';
        el.onchange = async () => {
          try {
            const f = el.files?.[0];
            if (f) {
              adopt(parseProject(await f.text()), f.name);
              await stash();
            }
          } catch (e) {
            notify(String(e));
          }
        };
        el.click();
      }
      set({ dialog: '' });
    } catch (e) {
      notify(String(e));
    }
  });
}
export async function full(exitOnly = false) {
  if (desktop) {
    const w = getCurrentWindow(),
      is = await w.isFullscreen();
    if (exitOnly && !is) return false;
    await w.setFullscreen(!is);
    await w.setDecorations(is);
    return true;
  }
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    return true;
  }
  if (!exitOnly) {
    await document.documentElement.requestFullscreen();
    return true;
  }
  return false;
}
export function closeApp() {
  guard(async () => {
    if (desktop) {
      await writeRecovery(JSON.stringify({ dirty: false, p: get().p }));
      await getCurrentWindow().destroy();
    } else set({ dialog: '' });
  });
}
export function minimize() {
  if (desktop) getCurrentWindow().minimize();
  else notify('最小化可在桌面版使用');
}
export function installWindow() {
  let disposed = false,
    unlisten: (() => void) | undefined;
  if (desktop)
    getCurrentWindow()
      .onCloseRequested(async (e) => {
        e.preventDefault();
        closeApp();
      })
      .then((f) => {
        unlisten = f;
        if (disposed) f();
      });
  return () => {
    disposed = true;
    unlisten?.();
  };
}
