import { useState } from 'react';
import { drawingIds, mm, spacerDrawings, type Drawing } from '../../../simulation-core/spacers';
import { supportsSpacerForecast } from '../../../simulation-core/spacerForecast';
import { get, set, send, submitOrders, useStudio } from './store';

export function SpacerStrip() {
  const s = useStudio();
  if (s.p.product !== 'gearbox-spacer') return null;
  return (
    <section className="spacer-strip" aria-label="隔圈分规格预测">
      {s.spacerOutlook ? (
        <div>
          {drawingIds.map((id, j) => (
            <span key={id} title={'未来 48 秒 ' + id + ' 预计出库'}>
              {(spacerDrawings[id].nominal / 1000).toFixed(2)} mm{' '}
              <b>{s.spacerOutlook!.bins.reduce((n, r) => n + r[j], 0).toFixed(1)}</b> 件
            </span>
          ))}
        </div>
      ) : (
        <small>{supportsSpacerForecast(s.p) ? '等待分规格预测' : '分规格预测适用于双线精磨示范布局'}</small>
      )}
      <button onClick={() => set({ dialog: 'spacerDrawing', traceId: null })}>零件图与测厚记录 ↗</button>
    </section>
  );
}

function DrawingView({ id }: { id: Drawing }) {
  const spec = spacerDrawings[id];
  return (
    <figure className="spacer-print">
      <svg
        viewBox="0 0 410 138"
        role="img"
        aria-label={id + ' 隔圈试制图，外径 96，内径 62，厚度 ' + mm(spec.nominal) + ' 毫米'}
      >
        <defs>
          <marker
            id="dim-arrow"
            viewBox="0 0 4 4"
            refX="3.5"
            refY="2"
            markerWidth="4"
            markerHeight="4"
            orient="auto-start-reverse"
          >
            <path d="M0 0 4 2 0 4Z" fill="currentColor" />
          </marker>
        </defs>
        <g fill="none" stroke="currentColor">
          <circle cx="91" cy="72" r="45" />
          <circle cx="91" cy="72" r="29" />
          <path opacity=".5" strokeDasharray="7 3 1 3" d="M33 72H149 M91 14V129" />
          <path d="M56 44 34 25H11 M111 91 138 110H168" />
          <path d="M211 65H233.5V76H211Z M315.5 65H338V76H315.5Z" />
          <path d="M198 70.5H352" opacity=".5" strokeDasharray="7 3 1 3" />
          <path
            opacity=".55"
            d="m212 75 10-10 m0 10 10-10 m85 10 10-10 m0 10 10-10 M341 65H378 M341 76H378"
          />
          <path d="M366 41V64 M366 98V77" markerEnd="url(#dim-arrow)" />
        </g>
        <g fill="currentColor" fontSize="12">
          <text x="10" y="19">
            Ø96
          </text>
          <text x="143" y="105">
            Ø62
          </text>
          <text x="208" y="108">
            剖面 · 厚度放大
          </text>
          <text x="288" y="31">
            {mm(spec.nominal)} ± {mm(spec.tolerance)}
          </text>
        </g>
      </svg>
      <figcaption>
        <strong>{id}</strong>
        <span>输入轴调整隔圈 · 试制图 · mm</span>
      </figcaption>
    </figure>
  );
}

export function SpacerRecords() {
  const s = useStudio(),
    snap = s.sim,
    id = s.traceId;
  const parts = Object.entries(snap?.units ?? {}).flatMap(([owner, u]) =>
    (u.active ? [u.active, ...u.queue] : u.queue).filter((p) => p.spacer).map((part) => ({ owner, part })),
  );
  const live = parts.find((r) => r.part.id === id),
    records = snap?.readings ?? [];
  const last = records
    .slice()
    .reverse()
    .find((r) => r.id === id);
  const [manual, M] = useState<Drawing>('GS-350');
  const drawing = live?.part.spacer?.drawing ?? last?.drawing ?? manual;
  const select = (v: Drawing) => {
    set({ traceId: null });
    M(v);
  };
  const measured = live ? live.part.spacer?.measured : last?.measured;
  const disposition = live ? live.part.spacer?.result : last?.result;
  return (
    <div className="spacer-records">
      <div className="spacer-tabs">
        {drawingIds.map((key) => (
          <button key={key} aria-pressed={key === drawing} onClick={() => select(key)}>
            {key} · {mm(spacerDrawings[key].nominal)} mm
          </button>
        ))}
      </div>
      <DrawingView id={drawing} />
      <label className="stack-label">
        工件追溯
        <select
          aria-label="选择追溯工件"
          value={id ?? ''}
          onChange={(e) => set({ traceId: e.target.value ? Number(e.target.value) : null })}
        >
          <option value="">查看图纸</option>
          {[...new Set([...parts.map((r) => r.part.id), ...records.map((r) => r.id), ...(id ? [id] : [])])]
            .sort((a, b) => b - a)
            .map((n) => (
              <option key={n} value={n}>
                工件 #{n}
              </option>
            ))}
        </select>
      </label>
      {id !== null && (
        <p className="spacer-reading">
          #{id} · {live?.part.order ?? last?.order ?? '—'} · {live?.owner ?? '已离开加工线'}
          <br />
          图纸 {mm(spacerDrawings[drawing].nominal)} mm　测厚{' '}
          {measured === undefined ? (last ? '待复测' : '待测') : mm(measured) + ' mm'}　{disposition}
        </p>
      )}
      <h4>最近测厚记录</h4>
      {records.length ? (
        <div className="spacer-ledger">
          <table aria-label="隔圈测厚记录">
            <thead>
              <tr>
                {['时刻', '工件 / 工单', '图号', '实测 mm', '处置'].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {records
                .slice()
                .reverse()
                .map((r, i) => (
                  <tr key={r.t + '-' + r.id + '-' + i}>
                    <td>{r.t} s</td>
                    <td>
                      <button onClick={() => set({ traceId: r.id })}>
                        #{r.id} · {r.order}
                      </button>
                    </td>
                    <td>{r.drawing}</td>
                    <td>{mm(r.measured)}</td>
                    <td>{r.result}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>首件到达测厚站后显示读数。</p>
      )}
    </div>
  );
}

export function SpacerCompare() {
  const s = useStudio(),
    result = s.spacerComparison;
  const canLive =
    s.orderConfirmed &&
    supportsSpacerForecast(s.p) &&
    s.p.orders?.length === 1 &&
    s.p.orders[0].drawing === 'GS-350' &&
    !s.settled;
  const run = (live: boolean) => {
    set({ comparing: true, spacerComparison: null });
    send('compareSpacerRush', { live });
  };
  return (
    <section className="spacer-compare">
      <h4>插单与换型</h4>
        <p>GS-350 生产中追加 8 件 GS-370。两种排程使用同一快照和相同速度，比较出库、排队和交期。采用排程会更新当前工单的分线和投料条件。</p>
      <div className="dialog-actions">
        <button disabled={s.comparing} onClick={() => run(false)}>
          运行 20＋8 件示例
        </button>
        <button disabled={!canLive || s.comparing} onClick={() => run(true)}>
          比较当前工单插单
        </button>
      </div>
      {result && (
        <>
          <p>
            {result.live ? '当前工单' : '半单示例'} · 分支起点 {result.t} s · 原单已交 {result.good} 件
          </p>
          <table aria-label="隔圈插单排程对照">
            <thead>
              <tr>
                <th>同一快照</th>
                {result.rows.map((r) => (
                  <th key={r.name}>{r.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ...drawingIds.map((id, i) => [
                  id + ' · 48 秒预测 / 实出',
                  ...result.rows.map(
                    (r) =>
                      r.prediction.bins.reduce((n, b) => n + b[i], 0).toFixed(2) +
                      ' / ' +
                      r.observed[i] +
                      ' 件',
                  ),
                ]),
                ...['A', 'B'].map((id, i) => [
                  id + ' 入口平均等待 · 预测 / 实际',
                  ...result.rows.map(
                    (r) => r.prediction.queues[i].toFixed(2) + ' / ' + r.queue[i].toFixed(2) + ' 件',
                  ),
                ]),
                ...['原单', '急单'].map((label, i) => [
                  label + '交付 / 逾期',
                  ...result.rows.map((r) =>
                    r.finish[i] === null ? '尚未交完' : r.finish[i] + ' / ' + r.late[i] + ' s',
                  ),
                ]),
                ['换型次数', ...result.rows.map((r) => r.setups)],
                ['分支耗电', ...result.rows.map((r) => r.energy.toFixed(3) + ' kWh')],
                ['收工状态', ...result.rows.map((r) => (r.settled ? '已收工' : '到达复演时限'))],
              ].map(([label, ...data]) => (
                <tr key={label}>
                  <th>{label}</th>
                  {data.map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {result.live && canLive && result.t === s.sim?.t && (
            <div className="dialog-actions">
              {result.rows.map((r) => (
                <button
                  key={r.name}
                  onClick={() => {
                    if (get().sim?.t === result.t) {
                      submitOrders(r.plan, 'edit');
                      set({ spacerComparison: null });
                    }
                  }}
                >
                  采用{r.name}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
