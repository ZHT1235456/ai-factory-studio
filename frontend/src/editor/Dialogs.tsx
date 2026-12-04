import { SpacerRecords } from './Spacers';
import { VehicleFloor } from './Vehicles';
import React, { useEffect, useState } from 'react';
import {
  X,
  Server,
  Database,
  Save,
  Download,
  Camera,
  Plug,
  Plus,
  FileUp,
  FolderOpen,
  Play,
  Layers,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useStudio, get, set, send, change, notify, openOrders } from './store';
import { desktop, open, newProject, recover, resolveGuard, closeApp, save, exportText } from './io';
import { useLab, connect, disconnect, request, loadModel } from '../worldmodel/client';
import { capture } from '../renderer/Viewport';
import { Button, Num } from './widgets';
import { Orders } from './Orders';
import { Circulation } from './Circulation';
import {
  crossLineDemo,
  sortingDemo,
  spacerDemo,
  closedLoopDemo,
  parseProject,
  usesCirculation,
} from '../../../simulation-core/project';
import beltExample from '../../../examples/belt-return.aifactory?raw';
export function Dialogs() {
  const dialog = useStudio((s) => s.dialog),
    p = useStudio((s) => s.p),
    lab = useLab();
  const [recent, R] = useState<string[]>([]),
    [endpoint, E] = useState('http://127.0.0.1:18609'),
    [token, K] = useState(''),
    [alias, A] = useState('lab-zht'),
    [manual, M] = useState(false),
    [epochs, N] = useState(30),
    [episodes, C] = useState(20),
    [steps, S] = useState(64),
    [randomized, Q] = useState(true),
    [compute, G] = useState('cpu'),
    [dataset, D] = useState('topology-v3-609'),
    [busy, B] = useState(false),
    [cards, CC] = useState(1);
  useEffect(() => {
    if (dialog === 'project' && desktop)
      invoke<string[]>('recent')
        .then(R)
        .catch((e) => notify(String(e)));
  }, [dialog]);
  useEffect(() => {
    const available = lab.status?.datasets;
    if (available?.length && !available.includes(dataset))
      D(available.includes('topology-v3-609') ? 'topology-v3-609' : available[0]);
  }, [dataset, lab.status?.datasets]);
  const [notices, showNotices] = useState('');
  useEffect(() => {
    if (dialog === 'licenses')
      import('../../../docs/licenses/third-party.txt?raw').then((m) => showNotices(m.default));
  }, [dialog]);
  if (!dialog) return null;
  const close = () => {
    if (dialog === 'orders' && get().orderPending) return;
    if (dialog === 'unsaved') void resolveGuard('cancel');
    else set({ dialog: '' });
  };
  const action = async (fn: () => unknown) => {
    B(true);
    try {
      await fn();
    } catch (e) {
      notify(String(e));
    } finally {
      B(false);
    }
  };
  const titles: Record<string, string> = {
    project: '项目管理',
    circulation: '生产闭环',
    stationRates: '生产闭环',
    spacerDrawing: '隔圈图纸与测厚',
    vehicleFloor: '整车总装与配套',
    orders: '生产工单',
    guide: '新手向导',
    unsaved: '保存项目修改？',
    exit: '退出 AI Factory Studio？',
    recover: '发现自动保存的项目',
    data: '数据采集',
    lab: '实验室与训练',
    settings: '工作台设置',
    keys: '快捷键',
    licenses: '第三方许可',
  };
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target && dialog !== 'unsaved') close();
      }}
    >
      <section
        className={
          'dialog' +
          (dialog === 'orders' ? ' orders-dialog' : '') +
          (['spacerDrawing', 'vehicleFloor', 'circulation'].includes(dialog) && p.product
            ? ' spacer-dialog'
            : '')
        }
        role="dialog"
        aria-modal="true"
        aria-label={titles[dialog]}
        onKeyDown={(e) => {
          if (dialog !== 'orders' || e.key !== 'Tab') return;
          const nodes = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled');
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (e.shiftKey && e.target === first) {
            e.preventDefault();
            last?.focus();
          }
          if (!e.shiftKey && e.target === last) {
            e.preventDefault();
            first?.focus();
          }
        }}
      >
        <header>
          <h2>{titles[dialog]}</h2>
          <Button label="关闭对话框" icon={X} onClick={close} />
        </header>
        <div className="dialog-body">
          {(dialog === 'circulation' || dialog === 'stationRates') && (
            <Circulation showRates={dialog === 'stationRates'} />
          )}
          {dialog === 'orders' && <Orders />}
          {dialog === 'spacerDrawing' && <SpacerRecords />}
          {dialog === 'vehicleFloor' && <VehicleFloor />}
          {dialog === 'guide' && (
            <div className="guide-intro">
              <h3>搭一条能出件的输送线</h3>
              <p>
                放置供给站、传送带和成品出口，连接工艺，再亲手修正一次端口错位。第一件成品出库时，就完成了练习。
              </p>
              <p>练习会打开一个新项目。当前项目有修改时，可以先保存。</p>
              <div className="dialog-actions">
                <Button
                  label="开始搭线练习"
                  icon={Play}
                  className="primary"
                  onClick={() => newProject(true, true)}
                >
                  开始搭线练习
                </Button>
                <Button label="返回工作台" onClick={close}>
                  返回工作台
                </Button>
              </div>
            </div>
          )}
          {dialog === 'project' && (
            <>
              <div className="dialog-actions">
                <Button icon={Plus} label="新建空项目" onClick={() => newProject(true)}>
                  新建空项目
                </Button>
                <Button icon={Layers} label="整车总装工厂" onClick={() => newProject()}>
                  整车总装工厂
                </Button>
                <Button label="变速器隔圈示例" onClick={() => newProject(false, false, spacerDemo())}>
                  变速器隔圈示例
                </Button>
                <Button label="单线辊道加工示例" onClick={() => newProject(false, false, closedLoopDemo())}>
                  单线辊道加工示例
                </Button>
                <Button label="通用双线加工示例" onClick={() => newProject(false, false, sortingDemo())}>
                  通用双线加工示例
                </Button>
                <Button label="双来料分拣示例" onClick={() => newProject(false, false, crossLineDemo())}>
                  双来料分拣示例
                </Button>
                <Button
                  icon={Layers}
                  label="载入回程输送带产线"
                  onClick={() => newProject(false, false, parseProject(beltExample))}
                >
                  回程输送带示例
                </Button>
                <Button icon={FolderOpen} label="打开项目文件" onClick={() => open()}>
                  打开项目文件
                </Button>
                <Button
                  icon={Save}
                  label="保存项目文件"
                  onClick={() =>
                    action(async () => {
                      if (await save()) close();
                    })
                  }
                >
                  保存项目
                </Button>
                <Button
                  icon={Save}
                  label="项目另存为"
                  onClick={() =>
                    action(async () => {
                      if (await save(true)) close();
                    })
                  }
                >
                  另存为
                </Button>
              </div>
              <label className="stack-label">
                项目名称
                <input
                  defaultValue={p.name}
                  onBlur={(e) =>
                    change((d) => {
                      d.name = e.target.value.trim() || d.name;
                    })
                  }
                />
              </label>
              <div className="two">
                <Num
                  label="随机种子"
                  min={0}
                  max={4294967295}
                  step={1}
                  value={p.seed}
                  onChange={(v) =>
                    change((d) => {
                      d.seed = v;
                    })
                  }
                />
              </div>
              <Button label="编辑生产工单" onClick={() => openOrders()}>
                生产工单 · {p.order} 件
              </Button>
              <Button label="工单交付与回路配置" onClick={() => set({ dialog: 'circulation' })}>
                工单交付与回路配置
              </Button>
              {recent.length > 0 && (
                <>
                  <h4>最近项目</h4>
                  {recent.map((path, i) => (
                    <button key={path} className="recent" onClick={() => open(i)}>
                      <FileUp size={14} />
                      {path}
                    </button>
                  ))}
                </>
              )}
            </>
          )}
          {dialog === 'unsaved' && (
            <>
              <p>“{p.name}”有尚未保存的编辑。</p>
              <div className="dialog-actions">
                <Button label="保存并继续" className="primary" onClick={() => resolveGuard('save')}>
                  保存并继续
                </Button>
                <Button label="放弃这次修改" onClick={() => resolveGuard('discard')}>
                  放弃这次修改
                </Button>
                <Button label="取消" onClick={() => resolveGuard('cancel')}>
                  取消
                </Button>
              </div>
            </>
          )}
          {dialog === 'exit' && (
            <div className="dialog-actions">
              <Button label="退出软件" onClick={closeApp}>
                退出软件
              </Button>
              <Button label="继续工作" className="primary" onClick={close}>
                继续工作
              </Button>
            </div>
          )}
          {dialog === 'recover' && (
            <>
              <p>上次会话留下了尚未保存的编辑。</p>
              <div className="dialog-actions">
                <Button label="恢复项目" className="primary" onClick={() => recover()}>
                  恢复项目
                </Button>
                <Button label="使用示范产线" onClick={close}>
                  使用示范产线
                </Button>
              </div>
            </>
          )}
          {dialog === 'data' && (
            <>
              <p>
                每条轨迹记录设备连接、几何与搬运特征，以及动作和前后状态。
                {randomized ? '多布局数据按整类产线划分训练、验证和测试。' : '当前项目的数据按完整轨迹划分。'}
              </p>
              <div className="two">
                <Num label="轨迹数量" value={episodes} min={1} max={400} step={1} onChange={C} />
                <Num label="每条步数" value={steps} min={4} max={300} step={1} onChange={S} />
              </div>
              <label className="check">
                <input type="checkbox" checked={randomized} onChange={(e) => Q(e.target.checked)} />
                随机化设备、布局与工艺参数
              </label>
              <div className="dialog-actions">
                <Button
                  icon={Download}
                  label="导出本地轨迹"
                  onClick={() => {
                    send('data', { episodes, steps, randomize: randomized });
                    close();
                  }}
                >
                  导出 JSONL 轨迹
                </Button>
                <Button
                  icon={Camera}
                  label="采集多模态帧"
                  onClick={() =>
                    action(async () => {
                      const frame = capture();
                      if (await exportText(JSON.stringify(frame), 'json', 'factory-frame'))
                        notify('已导出 RGB、深度、分割与位姿');
                    })
                  }
                >
                  采集多模态帧
                </Button>
              </div>
            </>
          )}
          {dialog === 'settings' && (
            <>
              <label className="stack-label">
                渲染画质
                <select
                  value={get().quality}
                  onChange={(e) => set({ quality: e.target.value as '高' | '中' | '低' })}
                >
                  {['高', '中', '低'].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <div className="dialog-actions">
                <Button icon={Server} label="实验室服务配置" onClick={() => set({ dialog: 'lab' })}>
                  实验室服务配置
                </Button>
                <Button label="第三方许可" onClick={() => set({ dialog: 'licenses' })}>
                  第三方许可
                </Button>
                <Button label="快捷键帮助" onClick={() => set({ dialog: 'keys' })}>
                  快捷键
                </Button>
                <Button label="恢复自动保存" onClick={() => recover()}>
                  恢复自动保存
                </Button>
              </div>
            </>
          )}
          {dialog === 'licenses' && <pre className="license-text">{notices || '读取许可文本…'}</pre>}
          {dialog === 'keys' && (
            <dl className="shortcuts">
              {Object.entries({
                Space: '播放 / 暂停',
                'F11 / Esc': '切换 / 退出全屏',
                'Ctrl+S / Ctrl+Shift+S': '保存 / 另存为',
                'Ctrl+O / Ctrl+N': '打开 / 新建',
                'Ctrl+Z / Ctrl+Y': '撤销 / 重做',
                'W / E / R': '移动 / 旋转 / 缩放',
                'F / V': '聚焦设备 / 选择',
                'Ctrl+D / Delete': '复制 / 删除',
                'Shift+点击': '多选设备',
                '鼠标左键 / 右键拖动': '环绕 / 平移',
                滚轮: '缩放',
              }).map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt>{v}</dt>
                  <dd>
                    <kbd>{k}</kbd>
                  </dd>
                </React.Fragment>
              ))}
            </dl>
          )}
          {dialog === 'lab' && (
            <>
              <div className="connection-line">
                <i className={'dot ' + (lab.connected ? 'busy' : 'idle')} />
                <strong>{lab.connected ? lab.status?.server : lab.label}</strong>
                <span>SSH · FastAPI</span>
              </div>
              {!lab.connected ? (
                <>
                  <label className="check">
                    <input type="checkbox" checked={manual} onChange={(e) => M(e.target.checked)} />
                    使用已有本地转发
                  </label>
                  {manual ? (
                    <>
                      <label className="stack-label">
                        转发地址
                        <input value={endpoint} onChange={(e) => E(e.target.value)} />
                      </label>
                      <label className="stack-label">
                        访问令牌
                        <input value={token} type="password" onChange={(e) => K(e.target.value)} />
                      </label>
                    </>
                  ) : (
                    <label className="stack-label">
                      实验室网络
                      <select value={alias} onChange={(e) => A(e.target.value)}>
                        <option value="lab-zht">校园网 · lab-zht</option>
                        <option value="lab-zht-wifi">WiFi_609 · lab-zht-wifi</option>
                      </select>
                    </label>
                  )}
                  <Button
                    label="连接实验室"
                    className="primary"
                    icon={Plug}
                    disabled={busy}
                    onClick={() => action(() => connect(endpoint, token, manual ? undefined : alias))}
                  >
                    连接实验室
                  </Button>
                </>
              ) : (
                <>
                  <div className="gpus">
                    {lab.status?.gpus.map((g) => (
                      <div key={g.index}>
                        <b>GPU {g.index}</b>
                        <span>{g.name.replace('NVIDIA GeForce ', '')}</span>
                        <code>
                          {g.util}% · {(g.used / 1024).toFixed(1)} GiB
                        </code>
                        <progress max={100} value={g.util} />
                      </div>
                    ))}
                  </div>
                  <label className="stack-label">
                    训练集
                    <select value={dataset} onChange={(e) => D(e.target.value)}>
                      {lab.status?.datasets.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <div className="two">
                    <Num label="训练轮数" value={epochs} onChange={N} min={1} max={300} step={1} />
                    <label className="num">
                      <span>计算设备</span>
                      <select value={compute} onChange={(e) => G(e.target.value)}>
                        <option value="cpu">CPU</option>
                        <option value="cuda">空闲 GPU</option>
                      </select>
                    </label>
                    {compute === 'cuda' && (
                      <Num label="GPU 数量" min={1} max={4} step={1} value={cards} onChange={CC} />
                    )}
                  </div>
                  <div className="dialog-actions">
                    <Button
                      label="启动远程训练"
                      className="primary"
                      icon={Play}
                      disabled={busy}
                      onClick={() =>
                        action(async () => {
                          const res = await request('/v1/train', {
                            epochs,
                            dataset,
                            device: compute,
                            cards,
                            seed: p.seed,
                          });
                          notify('已提交 ' + res.job);
                        })
                      }
                    >
                      启动训练
                    </Button>
                    <Button
                      label="批量生成远程数据"
                      icon={Database}
                      disabled={busy}
                      onClick={() =>
                        action(async () => {
                          const res = await request('/v1/datasets', {
                            circulation: usesCirculation(p),
                            episodes: Math.max(10, episodes),
                            steps,
                            seed: p.seed,
                          });
                          notify('已提交 ' + res.job);
                        })
                      }
                    >
                      批量生成数据
                    </Button>
                  </div>
                  {lab.status?.jobs.map((j) => (
                    <div className="data-row" key={j.id}>
                      <code>{j.id}</code>
                      <span>
                        {j.state}{' '}
                        {j.progress
                          ? j.progress.model + ' ' + j.progress.epoch + '/' + j.progress.epochs
                          : ''}
                      </span>
                    </div>
                  ))}
                  <h4>已完成的检查点</h4>
                  {lab.status?.runs.map((v) => (
                    <div className="data-row" key={v}>
                      <code>{v}</code>
                      <Button label={'加载 ' + v} onClick={() => action(() => loadModel(v))}>
                        加载
                      </Button>
                    </div>
                  ))}
                  <Button label="断开实验室连接" onClick={() => disconnect()}>
                    断开连接
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
