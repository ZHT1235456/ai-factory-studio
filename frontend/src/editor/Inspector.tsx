import { atArm, keyOfPlan, selectedPlan } from '../../../simulation-core/armMotion';
import React, { useState } from 'react';
import {
  SlidersHorizontal,
  Focus,
  ChevronDown,
  TriangleAlert,
  Wrench,
  Box,
  ScanLine,
  Trash2,
  Copy,
  Target,
} from 'lucide-react';
import { Vector3 } from 'three';
import { statusName } from '../../../simulation-core/engine';
import { productive, type Device } from '../../../simulation-core/project';
import { inverse, limits } from '../procedural/robot';
import { useStudio, get, set, updateDevice, send, notify, duplicate, removeSelected } from './store';
import { Num, Button } from './widgets';
import { Preview } from './Preview';
export function Group({
  name,
  children,
  open = true,
}: {
  name: string;
  children: React.ReactNode;
  open?: boolean;
}) {
  return (
    <details open={open} className="props-group">
      <summary>
        <ChevronDown size={13} />
        {name}
      </summary>
      <div>{children}</div>
    </details>
  );
}
export function Inspector() {
  const p = useStudio((s) => s.p),
    ids = useStudio((s) => s.selected),
    sim = useStudio((s) => s.sim),
    layout = useStudio((s) => s.layout),
    collision = useStudio((s) => s.collisions),
    d = p.devices.find((n) => n.id === ids[0]);
  const [target, setTarget] = useState([0.5, 1.5, 0.25]);
  if (!d)
    return (
      <div className="empty">
        <Box size={25} />
        <p>选择设备以查看属性</p>
      </div>
    );
  const put = (patch: Partial<Device>) => updateDevice(d.id, patch),
    u = sim?.units[d.id];
  const plan = u?.job && selectedPlan(layout?.plans[keyOfPlan(d.id, u.job.from, u.job.to)], u.job.variant);
  const tending =
    d.kind === 'robot' && Object.values(layout?.plans ?? {}).some((plan) => plan.task && plan.robot === d.id);
  const issues = layout?.issues.filter((i) => i.devices.includes(d.id)) ?? [];
  const n = (key: keyof Device, label: string, min: number, max: number, step = 0.1, unit = '') => (
    <Num
      key={key}
      label={label}
      value={Number(d[key])}
      onChange={(v) => put({ [key]: v })}
      min={min}
      max={max}
      step={step}
      unit={unit}
    />
  );
  return (
    <>
      <div className="panel-title">
        <span>
          <SlidersHorizontal size={15} />
          设备属性
        </span>
        <Button icon={Focus} label="聚焦选中设备" onClick={() => set((s) => ({ focus: s.focus + 1 }))} />
      </div>
      <div className="panel-scroll inspector" key={d.id}>
        <div className="identity">
          <div>
            <small>{d.id}</small>
            <strong>{d.name}</strong>
            <span>
              <i className={'dot ' + (u?.mode ?? 'idle')} />
              {u?.stopped
                ? u.repair
                  ? '人工停机 · 待维修'
                  : '人工停机'
                : u
                  ? statusName[u.mode]
                  : '静态设施'}
            </span>
          </div>
          <Preview d={d} />
        </div>
        {ids.length > 1 && <div className="note">已选择 {ids.length} 台设备</div>}
        {issues.map((i, n) => (
          <div key={n} className="physical-issue">
            <b>{i.devices.join(' → ')}</b>
            <span>{i.message}</span>
          </div>
        ))}
        {u?.reason && <p className="note">{u.reason}</p>}
        {d.kind === 'robot' && (
          <label className="sorting-switch">
            <input
              type="checkbox"
              checked={!!d.sorting}
              onChange={(e) => put({ sorting: e.target.checked })}
            />
            按工单分拣
          </label>
        )}
        {tending && (
          <div className="motion-readout">
            <small>工件交接记录</small>
            <strong>
              已装入 {u?.loads ?? 0} 件 · 已取出 {u?.unloads ?? 0} 件
            </strong>
          </div>
        )}
        {u?.active?.tray && (
          <div className="data-row">
            <span>托盘 P{u.active.tray}</span>
            <code>
              {u.active.id < 0 ? '空盘回送' : '工件 #' + u.active.id}
              {u.active.reworkStation ? ' · 返修' : ''}
            </code>
          </div>
        )}
        {plan && u?.job && (
          <div className="motion-readout">
            <small>
              工件 #{u.job.partId} · {plan.from} → {plan.to}
            </small>
            <strong>
              {plan.task === 'load' ? '上料 · ' : plan.task === 'unload' ? '下料 · ' : ''}
              {u.job.retreat ? '退出取件区' : atArm(plan, u.job.elapsed).label}
            </strong>
          </div>
        )}
        <Group name="空间变换">
          <div className="two">
            {n('x', 'X 位置', -500, 500, 0.25, 'm')}
            {n('z', 'Z 位置', -500, 500, 0.25, 'm')}
            {n('yaw', '旋转', -3600, 3600, 5, '°')}
            {n('scale', '缩放', 0.1, 10, 0.1, '×')}
          </div>
        </Group>
        <Group name="工艺参数">
          {productive(d) ? (
            <>
              {d.kind === 'cnc' && (
                <label className="stack-label">
                  工件交接方式
                  <select
                    aria-label="工件交接方式"
                    value={d.backFace ? 'back' : d.frontFace ? 'front' : d.robotTended ? 'robot' : 'roller'}
                    onChange={(e) =>
                      put({
                        robotTended: ['robot', 'back'].includes(e.target.value),
                        backFace: e.target.value === 'back',
                        frontFace: e.target.value === 'front',
                      })
                    }
                  >
                    <option value="roller">两端滚道进出料</option>
                    <option value="front">正面锪平 · 滚道进出</option>
                    <option value="robot">外置单工装</option>
                    <option value="back">背面内孔倒角 · 翻面座</option>
                  </select>
                  {d.robotTended && <small>机床与机械臂双向连接。再将来料台连到臂、臂连到出料台。</small>}
                </label>
              )}
              <div className="two">
                {n('cycle', '工作周期', 1, 3600, 1, 's')}
                {n('capacity', '缓冲容量', 1, 100, 1, '件')}
                {n('kw', '额定功率', 0, 2000, 0.1, 'kW')}
                {n('quality', '合格概率', 0, 1, 0.001)}
                {d.kind === 'source' && (
                  <Num
                    label="周转托盘（0 为散件）"
                    value={d.palletCount ?? 0}
                    step={1}
                    min={0}
                    max={64}
                    onChange={(palletCount) => put({ palletCount })}
                  />
                )}
              </div>
              {u && (
                <Button
                  label={u.stopped ? '恢复设备' : '人工停机'}
                  onClick={() => send('stopStation', { id: d.id, stopped: !u.stopped })}
                >
                  {u.stopped ? '恢复设备' : '人工停机'}
                </Button>
              )}
              {d.kind === 'inspection' && (
                <div className="dialog-actions">
                  <Button
                    label="下件指定报废"
                    onClick={() => send('inspectNext', { id: d.id, outcome: 'scrap' })}
                  >
                    下件报废
                  </Button>
                  <Button
                    label="下件指定返修"
                    disabled={!p.circuits?.some((c) => c.kind === 'rework' && c.stops[0] === d.id)}
                    onClick={() => send('inspectNext', { id: d.id, outcome: 'rework' })}
                  >
                    下件返修
                  </Button>
                </div>
              )}
              {u?.nextInspection && <small>下次质检：{u.nextInspection === 'scrap' ? '报废' : '返修'}</small>}
              <div className="data-row">
                <span>当前队列</span>
                <code>
                  {u?.queue.length ?? 0} / {d.capacity}
                </code>
              </div>
            </>
          ) : (
            <p className="note">静态厂房设施</p>
          )}
        </Group>
        <Group name="设备与材质" open={false}>
          <label className="stack-label">
            设备名称
            <input defaultValue={d.name} onBlur={(e) => put({ name: e.target.value.trim() || d.name })} />
          </label>
          <label className="stack-label">
            场景分组
            <input defaultValue={d.group} onBlur={(e) => put({ group: e.target.value.trim() || '未分组' })} />
          </label>
          <div className="two">
            {n('width', '宽度', 0.05, 50, 0.05, 'm')}
            {n('depth', '深度', 0.04, 50, 0.05, 'm')}
            {n('height', '高度', 0.005, 50, 0.05, 'm')}
            <label className="num">
              <span>设备颜色</span>
              <input
                aria-label="设备颜色"
                type="color"
                value={d.color}
                onChange={(e) => put({ color: e.target.value })}
              />
            </label>
          </div>
          <select
            aria-label="材质"
            value={d.material}
            onChange={(e) => put({ material: e.target.value as Device['material'] })}
          >
            {['喷漆钢', '铝合金', '不锈钢'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Group>
        {d.kind === 'conveyor' && (
          <Group name="输送段">
            <select
              value={d.section}
              aria-label="输送段类型"
              onChange={(e) => put({ section: e.target.value as Device['section'] })}
            >
              {['直线', '转弯', '倾斜', '分流', '汇流'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Group>
        )}
        {d.kind === 'agv' && (
          <Group name="AGV 路径">
            <div className="data-row">
              <span>当前电量</span>
              <code>{u?.charge.toFixed(1)} %</code>
            </div>
            <label className="stack-label">
              局部路径点 [X, Z] · m
              <textarea
                key={JSON.stringify(d.route)}
                defaultValue={JSON.stringify(d.route)}
                onBlur={(e) => {
                  try {
                    put({ route: JSON.parse(e.target.value) });
                  } catch {
                    notify('请输入路径点数组');
                  }
                }}
              />
            </label>
          </Group>
        )}
        {d.kind === 'robot' && (
          <Group name="关节与逆运动学">
            <div className="two">
              {n('travel', '关节限位', 1, 180, 1, '°')}
              {d.joints.map((v, i) => (
                <Num
                  key={i}
                  label={'J' + (i + 1)}
                  value={v}
                  min={Math.max(-d.travel, limits[i][0])}
                  max={Math.min(d.travel, limits[i][1])}
                  step={1}
                  unit="°"
                  onChange={(x) => put({ joints: d.joints.map((old, j) => (i === j ? x : old)) })}
                />
              ))}
            </div>
            <div className="three">
              {target.map((v, i) => (
                <Num
                  key={i}
                  label={'目标 ' + 'XYZ'[i]}
                  value={v}
                  min={-4}
                  max={4}
                  onChange={(x) => setTarget(target.map((n, j) => (i === j ? x : n)))}
                />
              ))}
            </div>
            <Button
              icon={Target}
              label="求解末端位置"
              onClick={() => {
                const r = inverse(new Vector3(...target), d.joints, d.travel);
                put({ joints: r.joints });
                notify('末端位置残差 ' + r.error.toFixed(3) + ' m');
              }}
            >
              求解末端位置
            </Button>
          </Group>
        )}
        <Group name="可靠性与物理" open={false}>
          <div className="two">
            {n('failure', '故障概率', 0, 1, 0.001)}
            {n('repair', '维修时长', 1, 3600, 1, 's')}
            {n('mass', '质量', 0.01, 50000, 1, 'kg')}
            {n('friction', '摩擦系数', 0, 2, 0.05)}
          </div>
          <Button
            icon={Box}
            label="落体接触测试"
            onClick={() => window.dispatchEvent(new Event('factory-drop'))}
          >
            落体接触测试
          </Button>
        </Group>
        {collision.includes(d.id) && (
          <div className="warning">
            <TriangleAlert size={14} />
            与其他设备包围体相交
          </div>
        )}
        {u && (
          <div className="ins-actions">
            <Button
              icon={u.repair ? Wrench : TriangleAlert}
              label={u.repair ? '立即维修' : '注入故障'}
              onClick={() => send(u.repair ? 'repair' : 'fault', { id: d.id })}
            >
              {u.repair ? '立即维修' : '注入故障'}
            </Button>
            <Button
              icon={ScanLine}
              label="设备剖视"
              active={get().cut}
              onClick={() => set((s) => ({ cut: !s.cut }))}
            >
              剖视
            </Button>
          </div>
        )}
        <div className="ins-actions">
          <Button icon={Copy} label="复制设备" onClick={duplicate}>
            复制
          </Button>
          <Button icon={Trash2} label="删除设备" onClick={removeSelected}>
            删除
          </Button>
        </div>
      </div>
    </>
  );
}
