import React from 'react';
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
} from 'lucide-react';
import { statusName } from '../../../simulation-core/engine';
import { productive, type Device } from '../../../simulation-core/project';
import {
  isFeeder,
  kitNames,
  kits,
  roleKind,
  stageNames,
  vin,
  type Kit,
  type VehicleRole,
} from '../../../simulation-core/vehicle';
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
  if (!d)
    return (
      <div className="empty">
        <Box size={25} />
        <p>选择设备以查看属性</p>
      </div>
    );
  const put = (patch: Partial<Device>) => updateDevice(d.id, patch),
    u = sim?.units[d.id];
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
        {d.spacerOperation === 'grind' && (
          <div className="data-row">
            <span>当前加工图号</span>
            <code>
              {u?.toolDrawing ?? 'GS-350'}
              {u?.setup ? ' → ' + u.setup.drawing : ''}
            </code>
          </div>
        )}
        {p.product === 'gearbox-spacer' && (u?.active?.spacer || u?.queue[0]?.spacer) && (
          <button
            className="station-link"
            onClick={() => set({ dialog: 'spacerDrawing', traceId: (u.active ?? u.queue[0]).id })}
          >
            查看工件 #{(u.active ?? u.queue[0]).id} 的图纸与测厚 ›
          </button>
        )}
        {d.kind === 'transfer' && (
          <label className="sorting-switch">
            <input
              type="checkbox"
              checked={!!d.sorting}
              onChange={(e) => put({ sorting: e.target.checked })}
            />
            按工单分拣
          </label>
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
        {d.kind === 'transfer' && u?.active?.transferTo && (
          <p className="motion-readout">
            {u.active.id < 0 ? '空盘 P' + u.active.tray : '工件 #' + u.active.id} → {u.active.transferTo}
          </p>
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
              {p.product === 'ev-assembly' &&
                ['source', 'sink', 'assembly', 'inspection', 'conveyor'].includes(d.kind) && (
                  <>
                    <label className="stack-label">
                      整车工序
                      <select
                        aria-label="整车工序"
                        value={d.vehicleRole ?? ''}
                        onChange={(e) => {
                          const role = e.target.value as VehicleRole;
                          put({
                            vehicleRole: role || undefined,
                            vehicleKit:
                              role === 'kitSource' || role === 'kitLane'
                                ? (d.vehicleKit ?? 'battery')
                                : undefined,
                            capacity: 1,
                            palletCount: undefined,
                            ...(role && !d.vehicleRole
                              ? { width: 7.2, depth: 5.9, height: 3.8, name: stageNames[role] }
                              : {}),
                          });
                        }}
                      >
                        <option value="">选择总装工序</option>
                        {(Object.keys(stageNames) as VehicleRole[])
                          .filter((r) => roleKind(r) === d.kind)
                          .map((r) => (
                            <option key={r} value={r}>
                              {stageNames[r]}
                            </option>
                          ))}
                      </select>
                    </label>
                    {isFeeder(d) && (
                      <label className="stack-label">
                        供料模块
                        <select
                          aria-label="供料模块"
                          value={d.vehicleKit}
                          onChange={(e) => put({ vehicleKit: e.target.value as Kit })}
                        >
                          {kitNames.map((k) => (
                            <option key={k} value={k}>
                              {kits[k][0]}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {u?.active?.car && (
                      <button onClick={() => set({ traceId: u.active!.id, dialog: 'vehicleFloor' })}>
                        随车记录 · {vin(u.active.id)} ↗
                      </button>
                    )}
                    {u?.reason && <p>{u.reason}</p>}
                  </>
                )}
              {p.product === 'gearbox-spacer' &&
                ['source', 'cnc', 'inspection', 'conveyor'].includes(d.kind) && (
                  <label className="stack-label">
                    隔圈工序
                    <select
                      aria-label="隔圈工序"
                      value={d.spacerOperation ?? ''}
                      onChange={(e) => {
                        const op = e.target.value as Device['spacerOperation'];
                        put({
                          spacerOperation: op || undefined,
                          setupSeconds: op === 'grind' ? (d.setupSeconds ?? 36) : undefined,
                          frontFace: undefined,
                          finishBore: undefined,
                        });
                      }}
                    >
                      <option value="">通用设备</option>
                      {d.kind === 'source' && <option value="feed">环坯供料</option>}
                      {d.kind === 'cnc' && (
                        <>
                          <option value="datum">基准面预磨</option>
                          <option value="grind">端面精磨</option>
                        </>
                      )}
                      {d.kind === 'conveyor' && <option value="wash">清洗与吹干</option>}
                      {d.kind === 'inspection' && <option value="gauge">接触测厚</option>}
                    </select>
                  </label>
                )}
              {d.kind === 'cnc' && !p.product && (
                <label className="stack-label">
                  加工工序
                  <select
                    aria-label="加工工序"
                    value={d.finishBore ? 'finish' : d.frontFace ? 'front' : 'roller'}
                    onChange={(e) =>
                      put({ frontFace: e.target.value === 'front', finishBore: e.target.value === 'finish' })
                    }
                  >
                    <option value="roller">辊道进出 · 通用加工</option>
                    <option value="front">正面锪平</option>
                    <option value="finish">托盘定位 · 内孔精镗</option>
                  </select>
                </label>
              )}
              <div className="two">
                {n('cycle', '工作周期', 1, 3600, 1, 's')}
                {d.spacerOperation === 'grind' && n('setupSeconds', '换型用时', 1, 3600, 1, 's')}
                {d.kind === 'transfer' ? (
                  <span className="stack-label">
                    移载台容量<strong>1 件</strong>
                  </span>
                ) : (
                  n('capacity', '缓冲容量', 1, 100, 1, '件')
                )}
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
              {d.kind === 'inspection' && (!d.vehicleRole || d.vehicleRole === 'audit') && (
                <div className="dialog-actions">
                  <Button
                    label={d.spacerOperation === 'gauge' ? '模拟偏薄读数' : '下件指定报废'}
                    onClick={() => send('inspectNext', { id: d.id, outcome: 'scrap' })}
                  >
                    {d.spacerOperation === 'gauge' ? '模拟偏薄读数' : '下件报废'}
                  </Button>
                  <Button
                    label={d.spacerOperation === 'gauge' ? '模拟偏厚读数' : '下件指定返修'}
                    disabled={
                      d.spacerOperation !== 'gauge' &&
                      d.vehicleRole !== 'audit' &&
                      !p.circuits?.some((c) => c.kind === 'rework' && c.stops[0] === d.id)
                    }
                    onClick={() => send('inspectNext', { id: d.id, outcome: 'rework' })}
                  >
                    {d.spacerOperation === 'gauge' ? '模拟偏厚读数' : '下件返修'}
                  </Button>
                </div>
              )}
              {u?.nextInspection && (
                <small>
                  下次质检　
                  {d.spacerOperation === 'gauge'
                    ? u.nextInspection === 'scrap'
                      ? '偏薄读数'
                      : '偏厚读数'
                    : u.nextInspection === 'scrap'
                      ? '报废'
                      : '返修'}
                </small>
              )}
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
