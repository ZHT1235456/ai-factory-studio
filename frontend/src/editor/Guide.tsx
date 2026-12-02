import { useState } from 'react';
import { ArrowRight, BookOpen, Check, Play, ScanLine, X } from 'lucide-react';
import { port } from '../../../simulation-core/ports';
import { specs, type Kind } from '../../../simulation-core/project';
import { add, change, connect, get, send, set, useStudio } from './store';
import { Button } from './widgets';

const seen = 'factory-intro-seen-v2';
function remember() {
  try {
    localStorage.setItem(seen, '1');
  } catch {
    /* Preference storage is optional. */
  }
}
export function openGuide() {
  remember();
  if (get().guide) {
    set({ panel: 'flow', fullView: false });
    return;
  }
  set({ dialog: 'guide' });
}
export function GuideInvite() {
  const [hidden, hide] = useState(() => {
    try {
      return !!localStorage.getItem(seen);
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <div className="guide-invite">
      <BookOpen size={16} />
      <button
        onClick={() => {
          hide(true);
          openGuide();
        }}
      >
        第一次使用？搭一条练习线
      </button>
      <Button
        label="收起入门提示"
        icon={X}
        onClick={() => {
          remember();
          hide(true);
        }}
      />
    </div>
  );
}
const stations: { kind: Kind; x: number }[] = [
  { kind: 'source', x: -3.1 },
  { kind: 'conveyor', x: 0 },
  { kind: 'sink', x: 3.75 },
];
export function Guide() {
  const p = useStudio((s) => s.p),
    sim = useStudio((s) => s.sim),
    layout = useStudio((s) => s.layout),
    playing = useStudio((s) => s.playing);
  const devices = stations.map((s) => p.devices.find((d) => d.kind === s.kind)),
    missing = devices.findIndex((d) => !d);
  const [source, belt, sink] = devices;
  const links = [
    [source, belt],
    [belt, sink],
  ] as const;
  const pending = links.find(([a, b]) => a && b && !p.links.some((l) => l[0] === a.id && l[1] === b.id));
  const issue = layout?.issues.find(
    (i) => i.devices.includes(belt?.id ?? '') && i.devices.includes(sink?.id ?? ''),
  );
  const inputIssue = layout?.issues.find(
    (i) => i.devices.includes(source?.id ?? '') && i.devices.includes(belt?.id ?? ''),
  );
  const [tested, mark] = useState(false);
  const stopped = !!(sim?.units[belt?.id ?? '']?.mode === 'blocked' && issue);
  const finished = (sim?.good ?? 0) > 0;
  const fit = (up = belt, down = sink) => {
    if (!up || !down) return;
    change((v) => {
      const d = v.devices.find((n) => n.id === down.id)!;
      d.yaw = up.yaw;
      d.height = (((specs[d.kind][5] * up.height) / specs[up.kind][5]) * up.scale) / d.scale;
      const exit = port(up, true),
        inlet = port(d, false);
      d.x += exit[0] - inlet[0];
      d.z += exit[1] - inlet[1];
    });
    if (down === sink) mark(true);
    set({ selected: [down.id], panel: 'flow' });
  };
  const run = () => {
    send('speed', { value: 4 });
    if (!get().playing) send('play');
    set({ panel: 'flow' });
  };
  let stage = 1,
    title = '摆放三个工位',
    body = '可以从组件库拖入设备，也可以用下面的按钮按练习尺寸摆放。',
    button = '',
    act = () => {};
  if (missing >= 0) {
    button = '放置' + specs[stations[missing].kind][0];
    act = () => {
      const s = stations[missing];
      add(s.kind, s.x, 0);
    };
  } else if (pending) {
    stage = 2;
    title = '连接物料流向';
    body = '到左侧「工艺流」依次选上游和下游。连线决定顺序，设备还需要在空间中对接。';
    button = '连接 ' + pending[0]!.id + ' → ' + pending[1]!.id;
    act = () => {
      connect(pending[0]!.id, pending[1]!.id);
      set({ panel: 'flow' });
    };
  } else if (inputIssue) {
    stage = 3;
    title = '先校准进料端';
    body = inputIssue.message;
    button = '对齐传送带入口';
    act = () => fit(source, belt);
  } else if (issue) {
    stage = 3;
    title = stopped || tested ? '把出口移到交接点' : '观察一次断开的交接';
    body =
      stopped || tested
        ? '工件留在输送带末端。可以移动出口，或按下方按钮把出口入口对齐带面。'
        : issue.message + '。点击运行，下达练习工单，观察第一件工件在哪儿停住。';
    const immediate = stopped || tested || layout?.obstructed.includes(belt!.id);
    button = immediate ? '对齐出口入口' : playing ? '等待工件到达带尾' : '运行并观察堵塞';
    act = immediate ? () => fit() : run;
  } else if (layout?.issues.length) {
    stage = 3;
    title = '检查自定义布局';
    body = layout.issues[0].devices.join(' → ') + ' · ' + layout.issues[0].message;
    button = '定位冲突设备';
    act = () => set({ panel: 'flow', selected: layout.issues[0].devices, focus: get().focus + 1 });
  } else if (!finished) {
    stage = 4;
    title = '让第一件成品出库';
    body = '交接已对齐。运行练习线后，看工件经过输送带和出口，底部的成品产量会增加。';
    button = playing ? '正在输送' : '运行练习线';
    act = run;
  } else {
    stage = 5;
    title = '第一件成品已出库';
    body = '你的输送线已经连通。可以用 Ctrl+S 保存，也可以继续添加工位。';
    button = '完成向导';
    act = () => {
      if (get().playing) send('play');
      set({ guide: false });
    };
  }
  return (
    <aside className="guide-card" aria-label="搭线练习">
      <div className="guide-top">
        <span>
          <BookOpen size={14} /> 新手向导
        </span>
        <small>{stage} / 5</small>
        <Button label="退出向导" icon={X} onClick={() => set({ guide: false })} />
      </div>
      <div className="guide-track" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={i <= stage ? 'lit' : ''} />
        ))}
      </div>
      <div aria-live="polite">
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
      <Button
        label={button}
        icon={stage === 5 ? Check : stage === 3 ? ScanLine : stage === 4 ? Play : ArrowRight}
        className="primary"
        disabled={button === '正在输送' || button === '等待工件到达带尾'}
        onClick={act}
      >
        {button}
      </Button>
    </aside>
  );
}
