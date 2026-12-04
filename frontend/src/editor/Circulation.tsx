import { useMemo, useState } from 'react';
import { change, openOrders, send, set, useStudio } from './store';
import { Button, Num } from './widgets';
import { productive, scheduledOrders, sortingCells, type Circuit } from '../../../simulation-core/project';
import { orderCounts, statusName, WINDOW } from '../../../simulation-core/engine';
import { driveLabel, stationRate } from '../../../simulation-core/stationRates';
import { transferStroke } from '../../../simulation-core/transferTable';
import { SpacerCompare } from './Spacers';
import { VehicleModelPanel } from './Vehicles';

export function DispatchStrip() {
  const s = useStudio(),
    d = s.sim?.dispatch,
    last = d?.last,
    applied = d?.current ?? (last && last.t + WINDOW === s.sim?.t ? last : undefined);
  const sorters = useMemo(() => sortingCells(s.p), [s.p]);
  const sorter =
    sorters.find(
      (c) => s.selected.includes(c.station.id) || c.lanes.some((l) => s.selected.includes(l.id)),
    ) ?? sorters[0];
  const tableId = sorter?.station.id,
    unit = tableId ? s.sim?.units[tableId] : undefined;
  const part = unit?.active;
  const activity =
    unit?.stopped || unit?.repair
      ? '移载台停机'
      : (unit?.reason ??
        (sorter && part?.entry && unit?.exit
          ? (part.id < 0 ? '空盘 P' + part.tray : '#' + part.id) +
            ' → ' +
            part.transferTo +
            ' · ' +
            transferStroke(sorter.station, part.entry, unit.exit, 1 - unit.remaining / unit.duration).label
          : '等待来料'));
  return (
    <section className="dispatch-strip" aria-label="工单与自动调度">
      <div>
        <label>
          <input
            type="checkbox"
            role="switch"
            aria-label="自动调度"
            checked={!!d?.enabled}
            disabled={!s.sim}
            onChange={(e) => send('auto', { enabled: e.target.checked })}
          />
          自动调度
        </label>
        <button aria-label="查看工单与闭环" onClick={() => set({ dialog: 'circulation' })}>
          工单 {s.sim?.good ?? 0} / {s.p.order} ›
        </button>
      </div>
      <small>
        已交付 {s.sim?.good ?? 0} · 在制 {s.metrics?.wip ?? 0} · 待投料{' '}
        {s.p.order - (s.sim?.good ?? 0) - (s.metrics?.wip ?? 0)} {s.p.product === 'ev-assembly' ? '辆' : '件'}
      </small>
      {s.orderConfirmed && d?.enabled && (
        <button
          className="station-link"
          aria-label="查看设备调速"
          onClick={() => set({ dialog: 'stationRates' })}
        >
          {s.sim?.deliveredAt !== undefined
            ? '工单已交付'
            : applied
              ? '设备调速 · 已调整 ' +
                Object.values(applied.rates ?? {}).filter((r) => r !== 1).length +
                ' 台'
              : '设备调速 · 等待下个控制窗'}{' '}
          ›
        </button>
      )}
      {last && (
        <small>
          {last.t}–{last.t + 12} 秒 · 预计 {last.estimate.toFixed(1)} / 实出 {last.actual}{' '}
          {s.p.product === 'ev-assembly' ? '辆' : '件'}
        </small>
      )}
      {tableId && (
        <button
          className="cell-activity"
          aria-label={'聚焦移载台 ' + tableId}
          onClick={() => set((s) => ({ selected: [tableId], focus: s.focus + 1 }))}
        >
          <b>{tableId}</b> {activity}
          <span aria-hidden="true"> ›</span>
        </button>
      )}
      {sorter && (
        <details className="sort-lanes">
          <summary>
            分拣去向 ·{' '}
            {sorter.lanes.length === 2
              ? sorter.lanes.map((l) => l.id + ' ' + (unit?.sorted?.[l.id] ?? 0)).join(' / ')
              : sorter.lanes.length + ' 条支线'}
          </summary>
          <table aria-label="分拣支线实况">
            <thead>
              <tr>
                <th>接收工位</th>
                <th>状态</th>
                <th>已分入</th>
              </tr>
            </thead>
            <tbody>
              {sorter.lanes.map((lane) => {
                const u = s.sim?.units[lane.id];
                const destination =
                  lane.kind === 'conveyor' &&
                  s.p.links
                    .filter(([from]) => from === lane.id)
                    .map(([, to]) => s.p.devices.find((d) => d.id === to))
                    .find((d) => d?.kind === 'cnc');
                const machine = destination ? s.sim?.units[destination.id] : undefined;
                const status =
                  u?.stopped || u?.repair
                    ? '入口停机'
                    : machine?.stopped || machine?.repair
                      ? '机床停机'
                      : machine?.active
                        ? '加工 #' + machine.active.id
                        : part?.transferTo === lane.id
                          ? '等待交接'
                          : u?.active
                            ? (u.remaining ? '运行' : '待取') + ' #' + u.active.id
                            : u?.queue.length
                              ? '已到件'
                              : '空闲';
                return (
                  <tr key={lane.id}>
                    <th title={lane.name}>
                      {lane.id}
                      {destination && <small> · {destination.id}</small>}
                    </th>
                    <td>{status}</td>
                    <td>{unit?.sorted?.[lane.id] ?? 0} 件</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function CircuitEditor() {
  const p = useStudio((s) => s.p),
    routes = p.circuits ?? [];
  const [index, I] = useState<number | null>(null),
    [kind, K] = useState<Circuit['kind']>('pallet');
  const [stops, S] = useState<string[]>([]),
    [next, N] = useState(''),
    [station, M] = useState('');
  const [count, C] = useState(6),
    [limit, L] = useState(1),
    [fraction, F] = useState(0.65);
  const edit = (i: number) => {
    const c = routes[i];
    I(i);
    K(c.kind);
    S([...c.stops]);
    N('');
    if (c.kind === 'rework') {
      M(c.station);
      L(c.limit);
      F(c.recoverable);
    } else C(p.devices.find((d) => d.id === c.stops.at(-1))?.palletCount ?? 6);
  };
  const clear = () => {
    I(null);
    S([]);
    N('');
    M('');
  };
  const apply = () => {
    const c: Circuit =
      kind === 'pallet' ? { kind, stops } : { kind, stops, station, limit, recoverable: fraction };
    if (
      change((project) => {
        const list = (project.circuits ??= []);
        if (index === null) list.push(c);
        else list[index] = c;
        const source = project.devices.find((d) => d.id === stops.at(-1) && d.kind === 'source');
        if (kind === 'pallet' && source) source.palletCount = count;
      })
    )
      clear();
  };
  return (
    <div className="loop-routes">
      {routes.map((c, i) => (
        <div className="loop-route" key={i}>
          <strong>{c.kind === 'pallet' ? '空托盘回送' : '返修 · ' + c.station}</strong>
          <code>{c.stops.join(' → ')}</code>
          <div>
            <button onClick={() => edit(i)}>编辑</button>
            <button
              onClick={() => {
                change((p) => p.circuits!.splice(i, 1));
                clear();
              }}
            >
              移除
            </button>
          </div>
        </div>
      ))}
      <h4>{index === null ? '新增回路' : '编辑回路'}</h4>
      <select
        aria-label="回路类型"
        value={kind}
        onChange={(e) => {
          K(e.target.value as Circuit['kind']);
          S([]);
          M('');
        }}
      >
        <option value="pallet">空托盘回送</option>
        <option value="rework">返修与复检</option>
      </select>
      <p>
        {kind === 'pallet'
          ? '从卸料出口开始，依次添加搬运设备，最后选择接收空盘的供给站。'
          : '从质检站开始，依次添加途经设备，选定加工工位，最后回到同一质检站。'}
      </p>
      <div className="loop-stops">
        {stops.map((id, i) => (
          <button
            key={i}
            title={'移除第 ' + (i + 1) + ' 站'}
            onClick={() => S(stops.filter((_, j) => j !== i))}
          >
            {id} ×
          </button>
        ))}
      </div>
      <div className="dialog-actions">
        <select aria-label="回路途经设备" value={next} onChange={(e) => N(e.target.value)}>
          <option value="">选择下一站</option>
          {p.devices.filter(productive).map((d) => (
            <option key={d.id} value={d.id}>
              {d.id} · {d.name}
            </option>
          ))}
        </select>
        <Button
          label="追加途经设备"
          disabled={!next || stops.at(-1) === next}
          onClick={() => S([...stops, next])}
        >
          追加
        </Button>
      </div>
      {kind === 'pallet' ? (
        <Num label="供给站托盘数" min={1} max={64} step={1} value={count} onChange={C} />
      ) : (
        <>
          <label>
            返修工位{' '}
            <select aria-label="返修工位" value={station} onChange={(e) => M(e.target.value)}>
              <option value="">选择途经的加工设备</option>
              {p.devices
                .filter((d) => stops.includes(d.id) && ['cnc', 'assembly', 'injection'].includes(d.kind))
                .map((d) => (
                  <option key={d.id}>{d.id}</option>
                ))}
            </select>
          </label>
          <div className="two">
            <Num label="最多返修次数" min={1} max={8} step={1} value={limit} onChange={L} />
            <Num label="缺陷中可修比例" min={0} max={1} step={0.05} value={fraction} onChange={F} />
          </div>
        </>
      )}
      <div className="dialog-actions">
        <Button label="应用回路" disabled={stops.length < 2} onClick={apply}>
          应用回路
        </Button>
        {stops.length > 0 && (
          <Button label="清空回路草稿" onClick={clear}>
            清空草稿
          </Button>
        )}
      </div>
    </div>
  );
}

function StationPanel() {
  const { sim, p } = useStudio();
  if (!sim) return null;
  const { current, last, enabled } = sim.dispatch ?? {};
  const window =
    enabled && sim.good < p.order
      ? (current ?? (last && last.t + WINDOW === sim.t ? last : undefined))
      : undefined;
  return (
    <>
      <p>
        {sim.good >= p.order
          ? '工单已交付'
          : !enabled
            ? '手动控制'
            : !window
              ? '等待下个控制窗'
              : (current ? '执行中 ' : '上一窗 ') + window.t + '–' + (window.t + WINDOW) + ' 秒'}
        {' · 整线' +
          ['投料', '主轴', '物流'].map((v, i) => v + ' ' + Math.round(sim.action[i] * 100) + '%').join(' / ')}
      </p>
      <table className="station-table" aria-label="逐台设备调速">
        <thead>
          <tr>
            {['设备', '控制量', '指令倍率', '运行状态', '累计积压'].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.devices
            .filter((d) => driveLabel[d.kind])
            .map((d) => {
              const u = sim.units[d.id],
                rate = stationRate(d, window?.rates);
              return (
                <tr key={d.id}>
                  <th scope="row">{d.id}</th>
                  <td>{driveLabel[d.kind]}</td>
                  <td className={window && rate !== 1 ? 'changed-rate' : undefined}>
                    {!window ? '—' : rate === 0 ? '暂缓新料' : Math.round(100 * rate) + '%'}
                  </td>
                  <td title={u.reason}>{statusName[u.mode]}</td>
                  <td>{d.kind === 'conveyor' ? (u.pileSeconds ?? 0) + ' 秒' : '—'}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
      <p>
        100%
        为当前整线设置下的基础速度。设备按可达速度运行，交接区占用时等候。暂缓新料期间仍可接回空盘和返修件。
      </p>
      <p>同一辊道至少两个载荷同时停留一秒，累计积压增加一秒。</p>
    </>
  );
}

export function Circulation({ showRates = false }: { showRates?: boolean }) {
  const s = useStudio(),
    snap = s.sim;
  const [tab, T] = useState(showRates ? '设备调速' : '工单');
  if (!snap) return null;
  const rows = scheduledOrders(s.p);
  const compare = (acceptance: boolean) => {
    set({ comparing: true, comparison: null });
    send('compareDispatch', { acceptance });
  };
  return (
    <div className="loop-dialog">
      <div className="loop-tabs">
        {['工单', '设备调速', '回路', '对照'].map((v) => (
          <Button key={v} label={v} active={v === tab} onClick={() => T(v)}>
            {v}
          </Button>
        ))}
      </div>
      {tab === '工单' && (
        <>
          <table>
            <thead>
              <tr>
                {['工单', '目标', '投料', '合格出库', '报废', '在制'].map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const { issued, good, scrap, wip } = orderCounts(s.p, snap, o.id);
                return (
                  <tr key={o.id}>
                    <td>{o.id}</td>
                    <td>{o.quantity}</td>
                    <td>{issued}</td>
                    <td>{good}</td>
                    <td>{scrap}</td>
                    <td>{wip}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>
            返修 {snap.reworks ?? 0} 次 · 待复检 {s.loopObservation[24] ?? 0} 件 ·{' '}
            {snap.deliveredAt === undefined
              ? '尚欠 ' + (s.p.order - snap.good) + ' 件'
              : '交付于 ' + snap.deliveredAt + ' 秒'}
          </p>
          {Object.entries(snap.trayPools ?? {}).map(([home, ids]) => (
            <p key={home}>
              {home} 可用托盘 {ids.length} / {s.p.devices.find((d) => d.id === home)?.palletCount}
              {ids.length > 0 && <code>　{ids.map((n) => 'P' + n).join('、')}</code>}
            </p>
          ))}
          <p>在线空盘 {s.loopObservation[23] ?? 0} 只</p>
          <Button label="编辑生产工单" onClick={() => openOrders()}>
            {s.orderConfirmed ? '调整工单' : '开工填单'}
          </Button>
        </>
      )}
      {tab === '设备调速' && <StationPanel />}
      {tab === '回路' && <CircuitEditor />}
      {tab === '对照' && s.p.product === 'ev-assembly' && <VehicleModelPanel />}
      {tab === '对照' && s.p.product !== 'ev-assembly' && (
        <>
          {s.p.product === 'gearbox-spacer' && <SpacerCompare />}
          <p>从同一快照分别执行固定节拍、整线调度和逐台调速，最多推进 1800 个仿真秒。</p>
          <p>双线示范的 20 件验收从零开始，安排一次返修、一次报废，并在第 110–155 秒停掉 CNC-02。</p>
          <div className="dialog-actions">
            <Button label="从当前快照对照" disabled={s.comparing} onClick={() => compare(false)}>
              从当前快照对照
            </Button>
            <Button label="运行20件验收" disabled={s.comparing} onClick={() => compare(true)}>
              运行 20 件验收
            </Button>
          </div>
          {s.comparing && <p role="status">正在复演调度策略…</p>}
          <Button
            label="对照 JEPA 与固定节拍"
            disabled={s.comparing}
            onClick={() => {
              set({ comparing: true, sortingComparison: null });
              send('compareSorting');
            }}
          >
            对照 JEPA 与固定节拍
          </Button>
          {s.sortingComparison && (
            <>
              <p>
                同一批 20 件环件，精加工基准周期 72 秒，种子 609。固定节拍组采用额定速度，其余组由 JEPA
                逐台调速。各组均关闭随机故障，全检合格。
              </p>
              <table aria-label="移载结构与调速对照">
                <thead>
                  <tr>
                    <th>工单与调度</th>
                    <th>A / B 分入</th>
                    <th>最后交付</th>
                    <th>耗电</th>
                    <th>两线同时加工</th>
                  </tr>
                </thead>
                <tbody>
                  {s.sortingComparison.map((row) => (
                    <tr key={row.mode}>
                      <th>
                        {row.mode === 'auto'
                          ? '双线 · JEPA'
                          : row.mode === 'fixed'
                            ? '双线 · 固定节拍'
                            : row.mode === 'A-IN'
                              ? 'A 线 · JEPA'
                              : 'B 线 · JEPA'}
                      </th>
                      <td>
                        {row.sorted['A-IN'] ?? 0} / {row.sorted['B-IN'] ?? 0}
                      </td>
                      <td>{row.delivery === null ? '未交付' : row.delivery + ' 秒'}</td>
                      <td>{row.kWh.toFixed(2)} kWh</td>
                      <td>{row.parallelSeconds} 秒</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {s.comparison && (
            <table aria-label="调度对照结果">
              <caption>
                {s.comparison[0].acceptance ? '20 件验收' : '本线'} · 起点 {s.comparison[0].start} 秒
              </caption>
              <thead>
                <tr>
                  <th>指标</th>
                  <th>固定节拍</th>
                  <th>整线调度</th>
                  <th>逐台调速</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    '订单状态',
                    '交付时刻',
                    '投料 / 合格 / 报废',
                    '返修次数',
                    '结束在制 / 可用托盘',
                    '最高在制',
                    '辊道积压时间',
                    ...(s.comparison[0].acceptance ? ['停机期间最高在制'] : []),
                    '复演结束时刻',
                    '期间耗电',
                  ] as const
                ).map((name, i) => (
                  <tr key={name}>
                    <td>{name}</td>
                    {s.comparison!.map((r) => (
                      <td key={r.policy}>
                        {
                          [
                            r.settled
                              ? '已收工'
                              : r.good === r.target
                                ? '已交付，等待回送或设备归位'
                                : '到时未完成',
                            r.delivery === null ? '—' : r.delivery + ' 秒',
                            r.created + ' / ' + r.good + ' / ' + r.scrap,
                            r.reworks,
                            r.wip + ' / ' + r.freeTrays,
                            r.peakWip,
                            r.accumulationSeconds + ' 秒',
                            ...(r.acceptance ? [r.stopPeak] : []),
                            r.end + ' 秒',
                            r.kWh.toFixed(3) + ' kWh',
                          ][i]
                        }
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
