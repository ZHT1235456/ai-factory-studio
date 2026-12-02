import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  FolderOpen,
  Boxes,
  Network,
  Layers,
  Trash2,
  ArrowRight,
  Link2,
  Factory,
} from 'lucide-react';
import { specs, productive, transportLinks, type Kind } from '../../../simulation-core/project';
import { useStudio, set, pick, add, change, connect } from './store';
import { DeviceIcon, Button } from './widgets';
export function Tree() {
  const p = useStudio((s) => s.p),
    selected = useStudio((s) => s.selected),
    tab = useStudio((s) => s.panel),
    sim = useStudio((s) => s.sim),
    layout = useStudio((s) => s.layout);
  const [q, find] = useState(''),
    [closed, collapse] = useState<string[]>(['厂房设施']),
    [from, F] = useState(''),
    [to, T] = useState('');
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  return (
    <>
      <div className="panel-title">
        <span>
          <Layers size={15} />
          场景浏览器
        </span>
        <Button icon={Plus} label="添加设备" onClick={() => set({ panel: 'library' })} />
      </div>
      <div className="tabbar left-tabs">
        {(['tree', 'library', 'flow'] as const).map((k, i) => (
          <button key={k} className={tab === k ? 'chosen' : ''} onClick={() => set({ panel: k })}>
            {['场景树', '组件库', '工艺流'][i]}
          </button>
        ))}
      </div>
      <div className="panel-scroll">
        {tab !== 'flow' && (
          <label className="search">
            <Search size={14} />
            <input
              placeholder={tab === 'tree' ? '搜索名称或设备编号' : '搜索工业设备'}
              value={q}
              onChange={(e) => find(e.target.value)}
            />
          </label>
        )}
        {tab === 'tree' ? (
          <>
            <div className="tree-root">
              <Factory size={15} />
              <b>{p.name}</b>
              <span>{p.devices.length}</span>
            </div>
            {[...new Set(p.devices.map((d) => d.group))].map((group) => {
              const ds = p.devices.filter((d) => d.group === group && match(d.id + d.name));
              if (!ds.length) return null;
              const shut = closed.includes(group) && !q;
              return (
                <section className="tree-section" key={group}>
                  <button
                    className="tree-folder"
                    onClick={() => collapse(shut ? closed.filter((c) => c !== group) : [...closed, group])}
                  >
                    {shut ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    <FolderOpen size={14} />
                    {group}
                    <small>{ds.length}</small>
                  </button>
                  {!shut &&
                    ds.map((d) => (
                      <button
                        title={d.name + ' · ' + d.id}
                        key={d.id}
                        onClick={(e) => pick(d.id, e.ctrlKey || e.shiftKey)}
                        onDoubleClick={() => set((s) => ({ focus: s.focus + 1 }))}
                        className={'tree-row ' + (selected.includes(d.id) ? 'selected' : '')}
                      >
                        <DeviceIcon kind={d.kind} />
                        <span>{d.name}</span>
                        <code>{d.id}</code>
                        {productive(d) && <i className={'dot ' + (sim?.units[d.id]?.mode ?? 'idle')} />}
                      </button>
                    ))}
                </section>
              );
            })}
          </>
        ) : tab === 'library' ? (
          <>
            {['加工', '物流', '仓储', '设施'].map((cat) => (
              <section key={cat}>
                <h4>{cat}</h4>
                {(Object.keys(specs) as Kind[])
                  .filter((k) => specs[k][2] === cat && match(specs[k][0] + specs[k][1]))
                  .map((k) => (
                    <button
                      className="asset-row"
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('factory/kind', k)}
                      onClick={() => add(k)}
                      key={k}
                    >
                      <DeviceIcon kind={k} />
                      {specs[k][0]}
                      <Plus size={13} />
                    </button>
                  ))}
              </section>
            ))}
          </>
        ) : (
          <>
            <section className="physical-report" aria-label="物理检查结果">
              <h4>物理检查</h4>
              {layout?.issues.length ? (
                layout.issues.map((issue, i) => (
                  <button
                    className="physical-issue"
                    key={i}
                    onClick={() => {
                      set({
                        selected: issue.devices,
                        tool: 'select',
                        showPaths: true,
                        focus: useStudio.getState().focus + 1,
                      });
                    }}
                  >
                    <b>{issue.devices.join(' → ')}</b>
                    <span>{issue.message}</span>
                  </button>
                ))
              ) : (
                <span className="physical-ok">
                  {p.devices.length ? '当前布局未发现交接冲突' : '放置设备后检查交接条件'}
                </span>
              )}
            </section>
            <h4>
              工艺连接 <small>{p.links.length}</small>
            </h4>
            {p.links.map(([a, b]) => (
              <div className="edge" key={a + '>' + b}>
                <code>{a}</code>
                <ArrowRight size={12} />
                <code>{b}</code>
                <Button
                  icon={Trash2}
                  label={'断开 ' + a + ' 至 ' + b}
                  onClick={() =>
                    change((v) => {
                      v.links = v.links.filter((x) => x[0] !== a || x[1] !== b);
                    })
                  }
                />
              </div>
            ))}
            <h4>添加连接</h4>
            {[from, to].map((v, i) => (
              <select
                key={i}
                aria-label={i ? '下游设备' : '上游设备'}
                value={v}
                onChange={(e) => (i ? T : F)(e.target.value)}
              >
                <option value="">{i ? '选择下游设备' : '选择上游设备'}</option>
                {p.devices.filter(productive).map((d) => (
                  <option key={d.id}>{d.id}</option>
                ))}
              </select>
            ))}
            <Button
              icon={Link2}
              label="连接设备"
              disabled={!from || !to || from === to}
              onClick={() => connect(from, to)}
            >
              连接设备
            </Button>
            <Button label="管理托盘和返修回路" onClick={() => set({ dialog: 'circulation' })}>
              管理托盘和返修回路
            </Button>
          </>
        )}
      </div>
      <div className="rail-foot">
        <Boxes size={14} />
        <span>{p.devices.length} 台设备</span>
        <Network size={13} />
        <span>{transportLinks(p).length} 条连接</span>
      </div>
    </>
  );
}
