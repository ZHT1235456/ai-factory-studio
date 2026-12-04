import { useEffect, useState } from 'react';
import { Activity, ScrollText, ChartNoAxesCombined, Timer, ChevronDown } from 'lucide-react';
import { useStudio, send } from '../editor/store';
import { useLab } from '../worldmodel/client';
import { clock, Button } from '../editor/widgets';
import { Chart } from './Chart';
import vehicleReport from '../../../experiments/vehicle-jepa-cpu/metrics.json';
export function Timeline({ collapse }: { collapse: () => void }) {
  const s = useStudio(),
    report = useLab((x) => x.report),
    [tab, T] = useState(s.guide ? '事件日志' : '时间轴'),
    t = s.sim?.t ?? 0,
    min = s.times[0] ?? 0,
    max = s.times.at(-1) ?? 0;
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const sliderTime = pendingSeek === null ? t : Math.min(max, Math.max(min, pendingSeek));
  useEffect(() => {
    if ((pendingSeek === t && !s.playing) || !s.sim || min === max) setPendingSeek(null);
  }, [pendingSeek, t, s.sim, s.playing, min, max]);
  const events = s.sim?.events ?? [];
  return (
    <>
      <div className="terminal-head">
        {[Timer, ScrollText, Activity, ChartNoAxesCombined].map((I, i) => {
          const name = ['时间轴', '事件日志', '生产指标', '训练曲线'][i];
          return (
            <button className={tab === name ? 'on' : ''} key={name} onClick={() => T(name)}>
              <I size={13} />
              {name}
            </button>
          );
        })}
        <div className="spacer" />
        <code>{clock(t)}</code>
        <Button icon={ChevronDown} label="收起底部面板" onClick={collapse} />
      </div>
      {tab === '时间轴' ? (
        <div className="timeline-content">
          <div className="timeline-top">
            <span>设备轨道</span>
            <div>
              {Array.from({ length: 6 }, (_, i) => (
                <code key={i}>{clock(min + ((max - min) * i) / 5).slice(3)}</code>
              ))}
            </div>
          </div>
          <div className="tracks">
            {Object.entries(s.lanes)
              .slice(0, 4)
              .map(([id, states], i) => (
                <div className={'track track-' + i} key={id}>
                  <label>{id}</label>
                  <div>
                    {states.map((v, j) => (
                      <i
                        className={'state-' + v}
                        key={j}
                        title={id + ' · ' + v + ' · ' + (s.series[j]?.[0] ?? 0) + ' s'}
                      />
                    ))}
                  </div>
                </div>
              ))}
            <div className="scrubber-area">
              <input
                aria-label="仿真回放时间"
                type="range"
                min={min}
                max={max}
                disabled={!s.sim || max === min}
                value={sliderTime}
                onChange={(e) => {
                  const value = e.target.valueAsNumber;
                  setPendingSeek(value);
                  send('seek', { value });
                }}
              />
              <span style={{ left: (100 * (sliderTime - min)) / Math.max(1, max - min) + '%' }} />
            </div>
          </div>
        </div>
      ) : tab === '事件日志' ? (
        <div className="logs">
          {events
            .slice(-60)
            .reverse()
            .map((e, i) => (
              <div key={i}>
                <code>{clock(e.t)}</code>
                <i className={'dot ' + (e.type === 'warning' ? 'blocked' : 'busy')} />
                <code>{e.id}</code>
                <span>{e.message}</span>
              </div>
            ))}
        </div>
      ) : tab === '生产指标' ? (
        <div className="chart-panel">
          <div className="metric-summary">
            {s.metrics &&
              Object.entries({
                吞吐量: s.metrics.throughput.toFixed(1) + (s.p.product === 'ev-assembly' ? ' 辆/h' : ' 件/h'),
                利用率: (s.metrics.utilization * 100).toFixed(1) + '%',
                平均等待: s.metrics.wait.toFixed(1) + ' s',
                故障: s.metrics.faults + ' 次',
                良率: (100 * s.metrics.quality).toFixed(1) + '%',
              }).map(([k, v]) => (
                <span key={k}>
                  {k}
                  <b>{v}</b>
                </span>
              ))}
          </div>
          <div className="legend">
            <i />
            在制品 <i />
            累计成品
          </div>
          <Chart
            x={s.series.map((r) => r[0])}
            lines={[s.series.map((r) => r[1]), s.series.map((r) => r[2])]}
            labels={['在制品', '累计成品']}
          />
        </div>
      ) : s.p.product === 'ev-assembly' ? (
        <div className="chart-panel">
          <div className="legend">
            整车 JEPA 验证误差（辆） · 交付 / 待料 / 在制 · 第 {vehicleReport.best_epoch} 轮检查点
          </div>
          <Chart
            x={vehicleReport.validation_curve.map((_, i) => i + 1)}
            lines={[0, 1, 2].map((i) => vehicleReport.validation_curve.map((row) => row[i]))}
            labels={['交付误差', '待料误差', '在制误差']}
          />
        </div>
      ) : (
        <div className="chart-panel">
          <div className="legend">
            <i />
            Training Loss <i />
            Validation Loss · {report.hardware}
          </div>
          <Chart
            x={report.metrics.jepa.curve.map((v) => v.epoch)}
            lines={['train', 'validation'].map((k) =>
              report.metrics.jepa.curve.map((v) => v[k as 'train' | 'validation']),
            )}
            labels={['Training Loss', 'Validation Loss']}
          />
        </div>
      )}
    </>
  );
}
