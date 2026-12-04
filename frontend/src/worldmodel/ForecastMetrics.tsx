import { loopFields } from '../../../simulation-core/engine';
import type { Device, Kind } from '../../../simulation-core/project';
import type { SpacerOutlook } from '../../../simulation-core/spacerForecast';
import { drawingIds } from '../../../simulation-core/spacers';

type Metric = [(typeof loopFields)[number], string, string, Kind?];
const groups: [string, Metric[]][] = [
  [
    '闭环周转',
    [
      ['freePallets', '上料位空盘', '只'],
      ['returnPallets', '在线空盘', '只'],
      ['reworkWip', '返修在制', '件'],
      ['outstanding', '尚欠交付', '件'],
    ],
  ],
  [
    '产出与消耗',
    [
      ['good12s', '成品出库', '件'],
      ['kWh12s', '耗电', 'kWh'],
      ['reject12s', '质检剔除', '件', 'inspection'],
    ],
  ],
  [
    '在制品与等待',
    [
      ['WIP', '全线在制品', '件'],
      ['meanQueueAge', '每件在制品平均排队时长', '秒'],
      ['sourceQueue', '供给站占用', '件', 'source'],
      ['conveyorQueue', '输送与移载占用', '件', 'conveyor'],
      ['cncQueue', '机床占用', '件', 'cnc'],
      ['inspectionQueue', '质检站占用', '件', 'inspection'],
      ['agvQueue', '搬运车占用', '件', 'agv'],
      ['storeQueue', '立库占用', '件', 'warehouse'],
    ],
  ],
  [
    '设备状态',
    [
      ['blocked', '堵塞设备', '台'],
      ['faulted', '故障设备', '台'],
      ['utilization', '累计设备利用率', '%'],
      ['progress', '平均加工进度', '%'],
    ],
  ],
  [
    '首台搬运车',
    [
      ['agvX', '位置 X', 'm', 'agv'],
      ['agvZ', '位置 Z', 'm', 'agv'],
      ['battery', '剩余电量', '%', 'agv'],
    ],
  ],
  [
    '当前工艺参数',
    [
      ['feedCycle', '首个供给站周期', '秒', 'source'],
      ['cncCycle', '平均机床周期', '秒', 'cnc'],
      ['machines', '机床数量', '台'],
    ],
  ],
];
export function ForecastMetrics({
  rows,
  devices,
  spacers,
}: {
  rows: number[][] | null;
  devices: Device[];
  spacers?: SpacerOutlook | null;
}) {
  const last = rows?.at(-1);
  const format = (v: number | undefined, unit: string) =>
    v === undefined ? '—' : (unit === '%' ? 100 * v : v).toFixed(unit === 'kWh' ? 3 : 1);
  const energy = rows?.reduce((n, r) => n + r[9], 0);
  const cart = devices.find((d) => d.kind === 'agv');
  return (
    <details className="forecast-metrics">
      <summary>
        <strong>生产预测明细</strong>
        <span>
          48 秒末在制 <b>{format(last?.[0], '件')} 件</b>
        </span>
        <span>
          48 秒耗电 <b>{format(energy, 'kWh')} kWh</b>
        </span>
        <span className="forecast-expand">全部指标</span>
      </summary>
      <div className="forecast-scroll" tabIndex={0} aria-label="全部生产预测">
        {spacers && (
          <div className="spacer-queue-forecast" aria-label="未来48秒入口平均排队">
            <strong>入口平均排队 · 未来 48 秒</strong>
            <span>
              A 线 {spacers.queues[0].toFixed(2)} 件　 B 线 {spacers.queues[1].toFixed(2)} 件
            </span>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>预测指标</th>
              {[12, 24, 36, 48].map((t) => (
                <th key={t}>+{t} 秒</th>
              ))}
            </tr>
          </thead>
          {spacers && (
            <tbody>
              <tr className="forecast-group">
                <th colSpan={5}>分图号出库 · 各 12 秒内</th>
              </tr>
              {drawingIds.map((id, j) => (
                <tr key={id}>
                  <th scope="row">
                    {id} <small>件</small>
                  </th>
                  {spacers.bins.map((bin, i) => (
                    <td key={i}>{bin[j].toFixed(2)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          )}
          {groups
            .filter(([group]) => group !== '闭环周转' || last?.length === loopFields.length)
            .map(([group, metrics]) => (
              <tbody key={group}>
                <tr className="forecast-group">
                  <th colSpan={5}>
                    {group}
                    {group === '首台搬运车' ? ' · ' + (cart?.id ?? '未配置') : ''}
                    {group === '产出与消耗'
                      ? ' · 各 12 秒内'
                      : group === '在制品与等待'
                        ? ' · 时段末，按设备类别汇总'
                        : group === '设备状态'
                          ? ' · 时段末'
                          : ''}
                  </th>
                </tr>
                {metrics.map(([key, label, unit, kind]) => (
                  <tr key={key}>
                    <th scope="row">
                      {label} <small>{unit}</small>
                    </th>
                    {[0, 1, 2, 3].map((i) => (
                      <td key={i}>
                        {kind &&
                        !devices.some(
                          (d) => d.kind === kind || (kind === 'conveyor' && d.kind === 'transfer'),
                        )
                          ? '—'
                          : key === 'machines' && rows
                            ? rows[i][17].toFixed(0)
                            : format(rows?.[i][loopFields.indexOf(key)], unit)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
        </table>
      </div>
    </details>
  );
}
