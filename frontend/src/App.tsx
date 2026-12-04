import { Guide, GuideInvite, openGuide } from './editor/Guide';
import React, { useEffect, useState } from 'react';
import {
  Factory,
  BookOpen,
  ScanLine,
  Box,
  BrainCircuit,
  ChevronDown,
  Minus,
  X,
  Maximize,
  Minimize,
  FolderOpen,
  Save,
  Undo2,
  Redo2,
  Play,
  Pause,
  SkipForward,
  RotateCcw,
  Database,
  Settings2,
  Layers3,
  Activity,
  MousePointer2,
  Move,
  RotateCw,
  Scaling,
  Link2,
  Grid2X2,
  Magnet,
  Focus,
  Expand,
  Network,
  PanelLeftClose,
  PanelRightClose,
  PanelBottomOpen,
  Keyboard,
  Clock3,
  ClipboardList,
  Boxes,
  Gauge,
  Zap,
  PackageCheck,
  GitBranch,
} from 'lucide-react';
import { Tree } from './editor/Tree';
import { Inspector } from './editor/Inspector';
import { DispatchStrip } from './editor/Circulation';
import { Viewport } from './renderer/Viewport';
import { Timeline } from './visualization/Timeline';
import { ModelPanel } from './worldmodel/Panel';
import { ForecastMetrics } from './worldmodel/ForecastMetrics';
import { SpacerStrip } from './editor/Spacers';
import { VehicleStrip, VehicleModelPanel } from './editor/Vehicles';
import { Dialogs } from './editor/Dialogs';
import { useLab, initModel } from './worldmodel/client';
import { useStudio, get, set, send, undo, duplicate, removeSelected, notify, openOrders } from './editor/store';
import {
  closeApp,
  full,
  installWindow,
  minimize,
  newProject,
  open,
  recover,
  save,
  stash,
  resolveGuard,
} from './editor/io';
import { Button, Mark, clock } from './editor/widgets';
import './style.css';
function useLayout() {
  const [left, L] = useState(240),
    [right, R] = useState(262),
    [bottom, B] = useState(168),
    [flip, F] = useState(false);
  const resize = (e: React.PointerEvent, axis: 'left' | 'right' | 'bottom') => {
    const start = [e.clientX, e.clientY],
      value = axis === 'left' ? left : axis === 'right' ? right : bottom;
    e.currentTarget.setPointerCapture(e.pointerId);
    const node = e.currentTarget;
    const move = (ev: Event) => {
      const pe = ev as PointerEvent;
      const delta =
        axis === 'bottom'
          ? start[1] - pe.clientY
          : axis === 'left'
            ? pe.clientX - start[0]
            : start[0] - pe.clientX;
      const v = Math.max(
        axis === 'bottom' ? 95 : 170,
        Math.min(value + delta, axis === 'bottom' ? 330 : 370),
      );
      (axis === 'left' ? L : axis === 'right' ? R : B)(v);
    };
    const end = () => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', end);
      node.removeEventListener('lostpointercapture', end);
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', end);
    node.addEventListener('lostpointercapture', end);
  };
  return { left, right, bottom, L, R, B, flip, F, resize };
}
export default function App() {
  const s = useStudio(),
    lab = useLab(),
    layout = useLayout(),
    [loaded, ready] = useState(false),
    [viewMenu, view] = useState(false);
  useEffect(() => {
    const stopModelSync = initModel();
    set({ modelReady: true });
    recover(true).finally(() => ready(true));
    const un = installWindow();
    const handler = async (e: KeyboardEvent) => {
      const el = e.target as HTMLElement,
        edit = !!el?.closest('input,textarea,select,[contenteditable=true]'),
        ctrl = e.ctrlKey || e.metaKey,
        key = e.key.toLowerCase(),
        state = get();
      if (key === 'f11') {
        e.preventDefault();
        await full();
        return;
      }
      if (key === 'escape') {
        e.preventDefault();
        if (state.dialog) {
          if (state.dialog === 'orders' && state.orderPending) return;
          if (state.dialog === 'unsaved') await resolveGuard('cancel');
          else set({ dialog: '' });
          return;
        }
        if (state.fullView) {
          set({ fullView: false });
          return;
        }
        if (await full(true)) return;
        set({ dialog: 'exit' });
        return;
      }
      if (edit || state.dialog) return;
      if (ctrl && ['s', 'o', 'n', 'z', 'y', 'd'].includes(key)) {
        e.preventDefault();
        if (key === 's') await save(e.shiftKey);
        if (key === 'o') open();
        if (key === 'n') newProject(true);
        if (key === 'z') undo(e.shiftKey);
        if (key === 'y') undo(true);
        if (key === 'd') duplicate();
        return;
      }
      if (key === 'delete') {
        e.preventDefault();
        removeSelected();
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) send('play');
      }
      if (state.camera === '第一人称' && ['w', 'a', 's', 'd'].includes(key)) return;
      if (key === 'f') set({ focus: state.focus + 1 });
      if (key === 'v') set({ tool: 'select' });
      if (key === 'w') set({ tool: 'move' });
      if (key === 'e') set({ tool: 'rotate' });
      if (key === 'r') set({ tool: 'scale' });
    };
    window.addEventListener('keydown', handler);
    return () => {
      un();
      stopModelSync();
      window.removeEventListener('keydown', handler);
    };
  }, []);
  useEffect(() => {
    if (!loaded || !s.dirty) return;
    const id = setTimeout(() => stash().catch((e) => notify(String(e))), 550);
    return () => clearTimeout(id);
  }, [s.p, s.dirty, loaded]);
  const openDlg = (dialog: string) => set({ dialog });
  const toggleView = () => set((old) => ({ fullView: !old.fullView }));
  const m = s.metrics,
    t = s.sim?.t ?? 0,
    active = s.sim ? Object.values(s.sim.units).filter((u) => u.mode === 'busy').length : 0;
  const side = (which: 'tree' | 'inspector') =>
    which === 'tree' ? (
      <Tree />
    ) : s.mode === '仿真' ? (
      <Inspector />
    ) : s.p.product === 'ev-assembly' ? (
      <VehicleModelPanel />
    ) : (
      <ModelPanel />
    );
  const sideEl = (left: boolean) => {
    const width = left ? layout.left : layout.right;
    if (!width || s.fullView) return null;
    const kind = (left !== layout.flip ? 'tree' : 'inspector') as 'tree' | 'inspector';
    return (
      <aside
        className={'side ' + (left ? 'left' : 'right')}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('factory/panel')) e.preventDefault();
        }}
        onDrop={(e) => {
          const v = e.dataTransfer.getData('factory/panel');
          if (v && v !== kind) {
            e.preventDefault();
            layout.F(!layout.flip);
          }
        }}
      >
        <div
          className="drag-handle"
          draggable
          title="拖到另一侧交换面板"
          aria-label="拖动面板"
          onDragStart={(e) => e.dataTransfer.setData('factory/panel', kind)}
        >
          ⠿
        </div>
        {kind === 'inspector' && (
          <>
            <section className="live-model" aria-label="世界模型实时预测">
              <div className="live-model-title">
                <strong>
                  <BrainCircuit size={18} />
                  JEPA 世界模型
                </strong>
                <small>
                  {!s.sim
                    ? '正在读取产线'
                    : !s.outlook
                      ? '等待可预测工位'
                      : (s.playing ? '实时推演' : '当前快照') + ' · ' + clock(s.sim.t)}
                </small>
              </div>
              <div className="live-total">
                <small>{s.p.product === 'ev-assembly' ? '未来 48 秒预计交付' : '未来 48 秒预计出库'}</small>
                <strong>
                  {s.outlook ? s.outlook.reduce((a, b) => a + b[8], 0).toFixed(1) : '—'}{' '}
                  <em>{s.p.product === 'ev-assembly' ? '辆' : '件'}</em>
                </strong>
              </div>
              <div
                className="live-windows"
                aria-label={s.p.product === 'ev-assembly' ? '每 12 秒预计交付辆数' : '每 12 秒预测出库件数'}
              >
                {[0, 1, 2, 3].map((i) => (
                  <div key={i}>
                    <span>{s.outlook?.[i][8].toFixed(1) ?? '—'}</span>
                    <i
                      style={{
                        width:
                          ((s.outlook?.[i][8] ?? 0) / Math.max(1, ...(s.outlook?.map((o) => o[8]) ?? []))) *
                            100 +
                          '%',
                      }}
                    />
                    <small>
                      {i * 12}–{(i + 1) * 12}s
                    </small>
                  </div>
                ))}
              </div>
              <button
                onClick={() => {
                  set({ mode: '世界模型' });
                  if (!layout.right) layout.R(262);
                }}
              >
                比较策略 ↗
              </button>
            </section>
            <SpacerStrip />
            <VehicleStrip />
            <DispatchStrip />
            {s.p.product !== 'ev-assembly' && (
              <ForecastMetrics rows={s.outlook} devices={s.p.devices} spacers={s.spacerOutlook} />
            )}
          </>
        )}
        {side(kind)}
      </aside>
    );
  };
  return (
    <div className="studio">
      <header className="app-head">
        <div className="brand">
          <Mark />
          <span>
            AI FACTORY <b>STUDIO</b>
          </span>
        </div>
        <div className="mode-nav" aria-label="工作模式">
          {(['仿真', '世界模型', 'AI 规划'] as const).map((mode, i) => {
            const I = [Factory, BrainCircuit, GitBranch][i];
            return (
              <button
                key={mode}
                onClick={() => {
                  set({ mode });
                  if (!layout.right) layout.R(262);
                }}
                className={mode === s.mode ? 'current' : ''}
              >
                <I size={15} />
                {['仿真工作台', '世界模型', 'AI 规划'][i]}
              </button>
            );
          })}
        </div>
        <div className="spacer" />
        <button className="connection" onClick={() => openDlg('lab')}>
          <i className={'dot ' + (lab.connected ? 'busy' : 'local')} />
          <span>{lab.connected ? '实验室已连接' : '本地工作站'}</span>
        </button>
        <span className="header-sep" />
        <div className="win-controls">
          <Button icon={Minus} label="最小化" onClick={minimize} />
          <Button icon={Maximize} label="切换全屏 F11" onClick={() => full()} />
          <Button icon={X} label="关闭软件" onClick={closeApp} />
        </div>
      </header>
      <div className="toolbar">
        <button className="project-button" onClick={() => openDlg('project')}>
          <FolderOpen size={16} />
          <span>
            {s.p.name}
            {s.dirty ? ' *' : ''}
          </span>
          <ChevronDown size={13} />
        </button>
        <div className="tools">
          <Button icon={Save} label="保存项目 Ctrl+S" onClick={() => save()} />
          <i />
          <Button icon={Undo2} label="撤销 Ctrl+Z" disabled={!s.past.length} onClick={() => undo()} />
          <Button icon={Redo2} label="重做 Ctrl+Y" disabled={!s.next.length} onClick={() => undo(true)} />
        </div>
        <div className="playback">
          <Button icon={ClipboardList} label="生产工单" onClick={() => openOrders()}>
            工单
          </Button>
          <Button
            className={s.playing ? 'run running' : 'run'}
            icon={s.playing ? Pause : Play}
            label={
              s.playing ? '暂停仿真' : !s.orderConfirmed ? '开工填单' : s.settled ? '追加工单' : '运行仿真'
            }
            disabled={!s.sim}
            onClick={() => send('play')}
          >
            {s.playing ? '暂停' : !s.orderConfirmed ? '开工填单' : s.settled ? '追加工单' : '运行'}
          </Button>
          <Button icon={SkipForward} label="单步运行" onClick={() => send('step')} />
          <Button icon={RotateCcw} label="重置仿真" onClick={() => send('reset')} />
          <select
            aria-label="时间倍率"
            value={s.speed}
            onChange={(e) => send('speed', { value: +e.target.value })}
          >
            {[1, 2, 4, 8, 16, 32, 64].map((x) => (
              <option key={x} value={x}>
                {x}×
              </option>
            ))}
          </select>
        </div>
        <div className="toolbar-right">
          <Button
            label="新手向导"
            icon={BookOpen}
            onClick={() => {
              if (!layout.left) layout.L(240);
              openGuide();
            }}
          >
            新手向导
          </Button>
          <Button label="数据采集" icon={Database} onClick={() => openDlg('data')}>
            数据采集
          </Button>
          <Button label="工作台设置" icon={Settings2} onClick={() => openDlg('settings')} />
        </div>
      </div>
      <div
        className={'workspace ' + (s.fullView ? 'focus-view' : '')}
        style={{
          gridTemplateColumns: s.fullView
            ? 'minmax(0,1fr)'
            : (layout.left ? layout.left + 'px 4px ' : '') +
              'minmax(0,1fr)' +
              (layout.right ? ' 4px ' + layout.right + 'px' : ''),
        }}
      >
        {sideEl(true)}
        {layout.left > 0 && !s.fullView && (
          <div className="vsplit" onPointerDown={(e) => layout.resize(e, 'left')} />
        )}
        <main className="center">
          <div className="viewport-head">
            <div>
              <Box size={15} />
              <strong>三维视口</strong>
              <span className="minor">/</span>
              <small>场景 01</small>
            </div>
            <div className="viewport-switches">
              <Button
                icon={PanelLeftClose}
                label="切换左面板"
                onClick={() => layout.L(layout.left ? 0 : 240)}
              />
              <Button
                icon={PanelRightClose}
                label="切换右面板"
                onClick={() => layout.R(layout.right ? 0 : 262)}
              />
              <Button icon={s.fullView ? Minimize : Expand} label="独立视口全屏" onClick={toggleView} />
            </div>
          </div>
          <section className="viewport">
            <Viewport />
            {s.guide ? <Guide /> : loaded && !s.dialog && <GuideInvite />}
            <div className="viewport-label">
              <div className="view-mode">
                <i className={'dot ' + (s.playing ? 'busy' : 'ready')} />
                {!s.orderConfirmed
                  ? '待下达工单'
                  : s.settled
                    ? '本批已收工'
                    : s.playing
                      ? '仿真运行中'
                      : '仿真已暂停'}
              </div>
              <h1>{s.p.name}</h1>
            </div>
            <div className="view-picker">
              <button onClick={() => view(!viewMenu)}>
                <Layers3 size={13} />
                {s.camera}视图
                <ChevronDown size={11} />
              </button>
              {viewMenu && (
                <div>
                  {(['正交', '透视', '俯视', '第一人称'] as const).map((v) => (
                    <button
                      key={v}
                      onClick={() => {
                        set({ camera: v });
                        view(false);
                      }}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="view-tools">
              {(
                [
                  ['select', MousePointer2, '选择 V'],
                  ['move', Move, '移动 W'],
                  ['rotate', RotateCw, '旋转 E'],
                  ['scale', Scaling, '缩放 R'],
                  ['link', Link2, '连接端口'],
                ] as const
              ).map(([tool, I, label]) => (
                <Button
                  key={tool}
                  active={s.tool === tool}
                  icon={I}
                  label={label}
                  onClick={() => set({ tool })}
                />
              ))}
              <i />
              <Button
                icon={Grid2X2}
                active={s.grid}
                label="网格吸附"
                onClick={() => set({ grid: !s.grid })}
              />
              <Button
                icon={Magnet}
                active={s.ports}
                label="端口吸附"
                onClick={() => set({ ports: !s.ports })}
              />
              <Button
                icon={Network}
                active={s.showPaths}
                label="显示工艺连接"
                onClick={() => set({ showPaths: !s.showPaths })}
              />
              <Button icon={Focus} label="局部观察 F" onClick={() => set({ focus: s.focus + 1 })} />
            </div>
          </section>
          {!s.fullView && (
            <>
              <div className="kpis">
                {[
                  [PackageCheck, '成品产量', m?.good ?? 0, s.p.product === 'ev-assembly' ? '辆' : '件'],
                  [Boxes, '在制品', m?.wip ?? 0, s.p.product === 'ev-assembly' ? '辆' : '件'],
                  [Gauge, '设备 OEE', ((m?.oee ?? 0) * 100).toFixed(1), '%'],
                  [Zap, '累计能耗', (m?.energy ?? 0).toFixed(2), 'kWh'],
                ].map(([Icon, label, value, unit]) => {
                  const I = Icon as typeof Zap;
                  return (
                    <div key={String(label)}>
                      <span>
                        <I size={12} />
                        {String(label)}
                      </span>
                      <b>
                        {String(value)}
                        <small>{String(unit)}</small>
                      </b>
                    </div>
                  );
                })}
              </div>
              {layout.bottom > 0 ? (
                <>
                  <div className="hsplit" onPointerDown={(e) => layout.resize(e, 'bottom')} />
                  <div className="terminal" style={{ height: layout.bottom }}>
                    <Timeline key={s.projectSession} collapse={() => layout.B(0)} />
                  </div>
                </>
              ) : (
                <button className="show-timeline" onClick={() => layout.B(168)}>
                  <PanelBottomOpen size={13} />
                  展开时间轴
                </button>
              )}
            </>
          )}
        </main>
        {layout.right > 0 && !s.fullView && (
          <div className="vsplit" onPointerDown={(e) => layout.resize(e, 'right')} />
        )}{' '}
        {sideEl(false)}
      </div>
      <footer className="statusbar">
        <span>
          <i className="dot busy" />
          {s.dirty ? '已修改' : '就绪'}
        </span>
        <span>
          <Activity size={12} />
          {active} 台运行
        </span>
        <span>
          <Clock3 size={12} />
          {clock(t)}
        </span>
        <div className="spacer" />
        <button
          className="physical-status"
          onClick={() => {
            set({ panel: 'flow', showPaths: true, fullView: false });
            if (!layout.left) layout.L(240);
            if (layout.flip && !layout.right) layout.R(262);
          }}
          aria-label="查看物理检查"
        >
          <ScanLine size={13} />
          {s.layout?.issues.length ? '物理检查 · ' + s.layout.issues.length + ' 项待处理' : '物理检查'}
        </button>
        <span>Seed {s.p.seed}</span>
        <span>{s.quality}画质</span>
        <button title="快捷键" aria-label="快捷键" onClick={() => openDlg('keys')}>
          <Keyboard size={14} />
        </button>
      </footer>
      {s.toast && (
        <div role="status" className="toast">
          {s.toast}
        </div>
      )}
      <Dialogs />
    </div>
  );
}
