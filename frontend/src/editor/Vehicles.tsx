import { useState } from 'react';
import { Activity, ClipboardList, Focus } from 'lucide-react';
import { kitNames, kits, mainStages, stageNames, vin } from '../../../simulation-core/vehicle';
import { statusName } from '../../../simulation-core/engine';
import { vehicleReport as report } from '../../../simulation-core/vehicleModel';
import { openOrders, send, set, useStudio } from './store';

const focusStation = (id: string) =>
  set((s) => ({ selected: [id], focus: s.focus + 1, dialog: '', mode: '仿真' }));
export function VehicleStrip() {
  const s = useStudio();
  if (s.p.product !== 'ev-assembly') return null;
  const p = s.carOutlook;
  return (
    <section className="vehicle-strip" aria-label="整车总装概况">
      {p ? (
        <div>
          <span>
            预计待料 <b>{p.wait.toFixed(1)}</b> 辆
          </span>
          <span>
            预计在制 <b>{p.wip.toFixed(1)}</b> 辆
          </span>
        </div>
      ) : (
        <small>接通总装工序和八路配套后显示预测</small>
      )}
      <button onClick={() => set({ dialog: 'vehicleFloor', traceId: null })}>
        <ClipboardList size={13} /> 总装工位与随车记录 ↗
      </button>
    </section>
  );
}
export function VehicleFloor() {
  const s = useStudio(),
    snap = s.sim,
    ledger = snap?.vehicleLine;
  const [tab, T] = useState(s.traceId ? '随车记录' : '配套供料');
  if (!snap || !ledger) return null;
  const cells = s.p.devices.filter((d) => d.vehicleRole);
  const live = cells.flatMap((d) => {
    const p = snap.units[d.id]?.active;
    return p?.car
      ? [{ id: p.id, order: p.order!, where: d.name, serials: p.car.serials, repairs: p.car.repairs }]
      : [];
  });
  const records = [
    ...live,
    ...ledger.receipts.map((r) => ({
      id: r.id,
      order: r.order,
      where: r.outcome + ' · ' + r.at + ' s',
      serials: r.serials,
      repairs: r.repairs,
    })),
  ].sort((a, b) => a.id - b.id);
  const track = records.find((p) => p.id === s.traceId) ?? records[0],
    fitted = ledger.fitted.wheels;
  return (
    <div className="vehicle-board">
      <div className="vehicle-summary">
        <span>
          工单交付{' '}
          <b>
            {snap.good} / {s.p.order}
          </b>{' '}
          辆
        </span>
        <span>
          主线在制 <b>{live.length}</b> 辆
        </span>
        <span>
          终检返修 <b>{snap.reworks ?? 0}</b> 次
        </span>
      </div>
      <div className="vehicle-tabs">
        {['配套供料', '主线工位', '随车记录'].map((name) => (
          <button key={name} aria-pressed={tab === name} onClick={() => T(name)}>
            {name}
          </button>
        ))}
      </div>
      {tab === '配套供料' && (
        <table aria-label="八路模块配套">
          <thead>
            <tr>
              <th>模块 / 每车用量</th>
              <th>已备套</th>
              <th>已装套</th>
              <th>合装位</th>
              <th>备料控制</th>
            </tr>
          </thead>
          <tbody>
            {kitNames.map((k) => {
              const bay = cells.find((d) => d.vehicleRole === k),
                supply = cells.find((d) => d.vehicleRole === 'kitSource' && d.vehicleKit === k),
                u = bay && snap.units[bay.id],
                stopped = supply && snap.units[supply.id]?.stopped;
              return (
                <tr key={k}>
                  <th scope="row">
                    {kits[k][0]} <small>×{kits[k][1]}</small>
                  </th>
                  <td>{ledger.issued[k]}</td>
                  <td>{ledger.fitted[k]}</td>
                  <td>
                    <button disabled={!bay} onClick={() => bay && focusStation(bay.id)}>
                      {u?.reason?.startsWith('缺料')
                        ? '缺料'
                        : u?.sideKit
                          ? '已到料'
                          : u?.active
                            ? '在工位'
                            : '待车'}{' '}
                      ↗
                    </button>
                  </td>
                  <td>
                    <button
                      disabled={!supply}
                      aria-label={(stopped ? '恢复' : '暂停') + kits[k][0] + '备料'}
                      onClick={() => supply && send('stopStation', { id: supply.id, stopped: !stopped })}
                    >
                      {stopped ? '恢复供料' : '暂停供料'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {tab === '主线工位' && (
        <ol className="vehicle-route">
          {mainStages.map((r) => {
            const d = cells.find((d) => d.vehicleRole === r),
              u = d && snap.units[d.id];
            return (
              <li key={r}>
                <button disabled={!d} onClick={() => d && focusStation(d.id)}>
                  <code>{d?.id ?? '未连接'}</code>
                  <span>{stageNames[r]}</span>
                  <small>{u?.active ? vin(u.active.id) : u ? statusName[u.mode] : '待配置'}</small>
                  <Focus size={12} />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {tab === '随车记录' &&
        (track ? (
          <>
            <label className="stack-label">
              随车编号
              <select
                aria-label="随车编号"
                value={track.id}
                onChange={(e) => set({ traceId: Number(e.target.value) })}
              >
                {records.map((p) => (
                  <option key={p.id} value={p.id}>
                    {vin(p.id)} · {p.order}
                  </option>
                ))}
              </select>
            </label>
            <div className="traveler-head">
              <strong>{vin(track.id)}</strong>
              <span>
                {track.order} · {track.where} · 返修 {track.repairs} 次
              </span>
            </div>
            {live.some((v) => v.id === track.id) && (
              <button
                onClick={() => {
                  const d = cells.find((st) => snap.units[st.id]?.active?.id === track.id);
                  if (d) focusStation(d.id);
                }}
              >
                定位这辆车 ↗
              </button>
            )}
            <div className="vehicle-build-sheet">
              {kitNames.map((k) => (
                <div key={k} data-fitted={!!track.serials[k]}>
                  <span>{kits[k][0]}</span>
                  <code>
                    {track.serials[k]
                      ? 'M-' + (track.serials[k]! - 0x800000).toString().padStart(5, '0')
                      : '待装'}
                  </code>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p>车身上线后可按编号查看已安装的模块和检验结果。</p>
        ))}
      <div className="dialog-actions vehicle-actions">
        {!s.orderConfirmed ? (
          <button className="primary" onClick={() => openOrders('run')}>
            开工填单
          </button>
        ) : !fitted && !s.settled ? (
          <button onClick={() => send('firstVehicle')}>推进到首辆装上车轮</button>
        ) : null}
        {live.length > 0 && (
          <button
            onClick={() => {
              set({ traceId: live.reduce((a, b) => (a.id < b.id ? a : b)).id });
              T('随车记录');
            }}
          >
            查看线上首车
          </button>
        )}
      </div>
    </div>
  );
}
export function VehicleModelPanel() {
  const s = useStudio(),
    p = s.carOutlook,
    r = s.vehicleComparison;
  return (
    <>
      <div className="panel-title">
        <span>
          <Activity size={14} /> {s.mode === 'AI 规划' ? '整车节拍规划' : '整车装配 JEPA'}
        </span>
      </div>
      <div className="panel-scroll model-panel vehicle-model">
        <div className="data-row">
          <span>内置整车模型</span>
          <b>JEPA · {report.latent} 维</b>
        </div>
        <div className="data-row">
          <span>预测时域</span>
          <b>48 个仿真秒</b>
        </div>
        <div className="data-row">
          <span>训练 / 验证 / 测试轨迹</span>
          <code>{report.split_episodes.join(' / ')}</code>
        </div>
        <div className="data-row">
          <span>测试集交付量 MAE</span>
          <b>{report.test_mae[0].toFixed(3)} 辆</b>
        </div>
        <p>从当前快照保持各方案的速度 48 秒，比较 JEPA 预测和逐秒复演的交付、缺料等待与在制车辆数。</p>
        <button
          disabled={!p || s.comparing}
          onClick={() => {
            set({ comparing: true });
            send('compareVehicles');
          }}
        >
          比较三种节拍
        </button>
        {r && (
          <div className="vehicle-results" aria-label="整车节拍对照">
            <p>起点 {r.at} s · 预测 / 复演</p>
            {r.rows.map((v) => (
              <section key={v.name}>
                <strong>{v.name}</strong>
                {s.mode === 'AI 规划' && (
                  <div>投料 / 装配 / 物流 · {v.action.map((a) => Math.round(100 * a) + '%').join(' / ')}</div>
                )}
                <div>
                  交付{' '}
                  <b>
                    {v.prediction.bins.reduce((a, b) => a + b, 0).toFixed(2)} / {v.good}
                  </b>{' '}
                  辆
                </div>
                <div>
                  平均待料{' '}
                  <b>
                    {v.prediction.wait.toFixed(2)} / {v.wait.toFixed(2)}
                  </b>{' '}
                  辆
                </div>
                <div>
                  平均在制{' '}
                  <b>
                    {v.prediction.wip.toFixed(2)} / {v.wip.toFixed(2)}
                  </b>{' '}
                  辆
                </div>
                {s.mode === 'AI 规划' && v.kind !== 'current' && (
                  <button
                    onClick={() =>
                      v.kind === 'jepa'
                        ? send('auto', { enabled: true })
                        : send('action', { action: v.action })
                    }
                  >
                    {v.kind === 'jepa' ? '启用滚动调度' : '采用额定节拍'}
                  </button>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
