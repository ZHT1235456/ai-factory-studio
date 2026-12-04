import { drawingIds, spacerDrawings, mm, type Drawing } from '../../../simulation-core/spacers';
import { useEffect, useRef, useState } from 'react';
import { Clock3, ListPlus, Trash2 } from 'lucide-react';
import { scheduledOrders, sortingCells, type WorkOrder } from '../../../simulation-core/project';
import { orderCounts, validateOrderChange } from '../../../simulation-core/engine';
import { get, set, submitOrders, useStudio } from './store';
import { Button, clock } from './widgets';

type Row = { key: number; original?: string; order: WorkOrder };
const savedRows = (): Row[] =>
  scheduledOrders(get().p).map((order, key) => ({ key, original: order.id, order }));

export function Orders() {
  const s = useStudio();
  const [rows, setRows] = useState(savedRows);
  const serial = useRef(rows.length);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const field = list.current?.querySelector<HTMLInputElement>('input[type=number]');
    field?.focus();
    field?.select();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const t = s.sim?.t ?? 0;
  const intent = s.orderIntent === 'edit' && s.settled ? 'run' : s.orderIntent;
  const action =
    intent === 'step'
      ? '下达并单步'
      : intent === 'edit'
        ? '应用调整'
        : s.orderConfirmed
          ? '追加并开工'
          : '下达并开工';
  const status = !s.orderConfirmed ? '待下达' : s.settled ? '已收工' : s.playing ? '生产中' : '已暂停';
  const orders = rows.map((r) => r.order);
  const cells = sortingCells(s.p);
  const total = orders.reduce((n, o) => n + (Number.isFinite(o.quantity) ? o.quantity : 0), 0);
  const changeRows = (next: Row[]) => {
    setRows(next);
    if (get().orderError) set({ orderError: '' });
  };
  const update = (key: number, patch: Partial<WorkOrder>) =>
    changeRows(rows.map((r) => (r.key === key ? { ...r, order: { ...r.order, ...patch } } : r)));
  const add = (rush = false) => {
    let n = 1;
    const taken = new Set([...scheduledOrders(s.p).map((o) => o.id), ...orders.map((o) => o.id)]);
    while (taken.has('WO-' + n)) n++;
    const key = serial.current++;
    changeRows([
      ...rows,
      {
        key,
        order: {
          id: 'WO-' + n,
          quantity: rush ? 8 : 1,
          priority: rush ? 9 : 1,
          release: t,
          due: Math.min(100000000, t + (rush ? 900 : 1800)),
          ...(s.p.product === 'gearbox-spacer'
            ? { drawing: rush ? ('GS-370' as const) : ('GS-350' as const) }
            : {}),
        },
      },
    ]);
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLInputElement>('[data-row="' + key + '"] input')?.focus(),
    );
  };
  return (
    <form
      className="order-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const live = get();
          validateOrderChange(live.p, live.sim, orders);
          submitOrders(orders, intent);
        } catch (error) {
          set({ orderError: error instanceof Error ? error.message : String(error) });
        }
      }}
    >
      <div className="order-context">
        <strong>{s.p.name}</strong>
        <span>
          <Clock3 size={13} />
          {clock(t)} · {status}
        </span>
      </div>
      <p className="order-hint">时间从仿真开始计算。供给站先投优先级较高的工单，同级先投交期较早的工单。</p>
      <div className="order-list" ref={list}>
        {rows.map(({ key, original, order: o }) => {
          const counts = original
            ? orderCounts(s.p, s.sim, original)
            : { issued: 0, good: 0, wip: 0, scrap: 0 };
          const committed = counts.good + counts.wip;
          const validQuantity = Number.isInteger(o.quantity) && o.quantity >= 1;
          return (
            <fieldset
              className="order-card"
              disabled={s.orderPending}
              key={key}
              data-row={key}
              aria-label={'工单 ' + (o.id || '未编号')}
            >
              <div className="order-card-head">
                <label>
                  工单号
                  <input
                    aria-label="工单号"
                    value={o.id}
                    readOnly={!!counts.issued && o.id === original}
                    onChange={(e) => update(key, { id: e.target.value })}
                    maxLength={50}
                  />
                </label>
                <Button
                  icon={Trash2}
                  label={counts.issued ? '已投料的工单须保留' : '移除工单 ' + o.id}
                  disabled={!!counts.issued || s.orderPending}
                  onClick={() => changeRows(rows.filter((r) => r.key !== key))}
                />
              </div>
              <div className="order-fields">
                {(
                  [
                    [
                      'quantity',
                      s.p.product === 'ev-assembly' ? '目标数量（辆）' : '目标数量（件）',
                      Math.max(1, committed),
                      1000000,
                    ],
                    ['priority', '优先级（0–10）', 0, 10],
                    ['release', '可投料时间（秒）', 0, 100000000],
                    ['due', '交期（秒）', 0, 100000000],
                  ] as const
                ).map(([field, label, min, max]) => (
                  <label key={field}>
                    {label}
                    <input
                      type="number"
                      aria-label={label}
                      value={Number.isFinite(o[field]) ? o[field] : ''}
                      min={min}
                      max={max}
                      step={field === 'quantity' ? 1 : 'any'}
                      onChange={(e) => update(key, { [field]: e.target.valueAsNumber })}
                    />
                  </label>
                ))}
              </div>
              {s.p.product === 'gearbox-spacer' && (
                <div className="two">
                  <label className="stack-label">
                    零件图号
                    <select
                      aria-label="隔圈图号"
                      value={o.drawing}
                      disabled={counts.issued > 0}
                      onChange={(e) => update(key, { drawing: e.target.value as Drawing })}
                    >
                      {drawingIds.map((d) => (
                        <option key={d} value={d}>
                          {d} · {mm(spacerDrawings[d].nominal)} mm
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="stack-label">
                    投料条件
                    <select
                      aria-label="前置工单"
                      value={o.afterOrder ?? ''}
                      onChange={(e) => update(key, { afterOrder: e.target.value || undefined })}
                    >
                      <option value="">到时可投料</option>
                      {orders
                        .filter((p) => p.id !== o.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.id} 交完
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              )}
              {cells.map(({ station, lanes }) => (
                <label className="order-routing" key={station.id}>
                  {station.id} 分拣去向
                  <select
                    aria-label={station.id + ' 分拣去向'}
                    value={o.sortDestinations?.[station.id] ?? ''}
                    onChange={(e) => {
                      const next = { ...o.sortDestinations };
                      if (e.target.value) next[station.id] = e.target.value;
                      else delete next[station.id];
                      update(key, { sortDestinations: Object.keys(next).length ? next : undefined });
                    }}
                  >
                    <option value="">自动分配可用支线</option>
                    {lanes.map((lane) => (
                      <option key={lane.id} value={lane.id}>
                        {lane.name}（{lane.id}）
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <div className="order-progress" aria-hidden="true">
                <i
                  style={{
                    width: (validQuantity ? (100 * counts.good) / Math.max(o.quantity, committed) : 0) + '%',
                  }}
                />
                <i
                  style={{
                    width: (validQuantity ? (100 * counts.wip) / Math.max(o.quantity, committed) : 0) + '%',
                  }}
                />
              </div>
              <div className="order-counts">
                <span>
                  已交付 <b>{counts.good}</b>
                </span>
                <span>
                  在制 <b>{counts.wip}</b>
                </span>
                <span>
                  待投料 <b>{validQuantity ? Math.max(0, o.quantity - committed) : '—'}</b>
                </span>
                {counts.scrap > 0 && (
                  <span>
                    已报废 <b>{counts.scrap}</b>
                  </span>
                )}
              </div>
            </fieldset>
          );
        })}
        {!rows.length && <p className="order-hint">添加一张工单，填写本批次的生产目标。</p>}
        <Button
          icon={ListPlus}
          label="添加工单"
          disabled={rows.length >= 128 || s.orderPending}
          onClick={() => add()}
        >
          添加工单
        </Button>
        {s.p.product === 'gearbox-spacer' && (
          <Button
            label="添加 3.70 mm 急单"
            disabled={rows.length >= 128 || s.orderPending}
            onClick={() => add(true)}
          >
            添加 3.70 mm 急单
          </Button>
        )}
      </div>
      {s.orderError && (
        <div className="order-error" role="alert">
          {s.orderError}
          <button
            type="button"
            onClick={() => {
              const saved = savedRows();
              serial.current = saved.length;
              changeRows(saved);
            }}
          >
            重读当前工单
          </button>
        </div>
      )}
      <footer className="order-footer">
        <span>
          {orders.length} 张工单 · 合计 <b>{total}</b> {s.p.product === 'ev-assembly' ? '辆' : '件'}
        </span>
        <Button label="取消" onClick={() => set({ dialog: '' })} disabled={s.orderPending}>
          取消
        </Button>
        <button
          className="btn primary"
          type="submit"
          disabled={!s.sim || s.orderPending || !rows.length || (s.settled && total <= (s.sim?.good ?? 0))}
        >
          {action}
        </button>
      </footer>
    </form>
  );
}
