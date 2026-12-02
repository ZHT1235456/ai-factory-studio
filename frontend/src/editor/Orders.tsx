import { useState } from 'react';
import { ListPlus, Trash2 } from 'lucide-react';
import { type WorkOrder } from '../../../simulation-core/project';
import { change, get, notify } from './store';
import { Button, Num } from './widgets';
export function Orders() {
  const [orders, setOrders] = useState<WorkOrder[]>(() => get().p.orders ?? []);
  const update = (i: number, patch: Partial<WorkOrder>) =>
    setOrders((v) => v.map((o, j) => (i === j ? { ...o, ...patch } : o)));
  return (
    <details className="props-group">
      <summary>工单排程</summary>
      <div>
        {orders.map((o, i) => (
          <section key={i} className="order-block">
            <div className="data-row">
              <code>{o.id}</code>
              <Button
                icon={Trash2}
                label={'移除工单 ' + o.id}
                onClick={() => setOrders((v) => v.filter((_, j) => j !== i))}
              />
            </div>
            <div className="two">
              {(
                [
                  ['quantity', '数量', 1, 1000000],
                  ['priority', '优先级', 0, 10],
                  ['release', '可投料时间（s）', 0, 100000000],
                  ['due', '交期（s）', 0, 100000000],
                ] as const
              ).map(([k, name, min, max]) => (
                <Num
                  key={k}
                  label={name}
                  min={min}
                  max={max}
                  step={1}
                  value={o[k]}
                  onChange={(n) => update(i, { [k]: n })}
                />
              ))}
            </div>
          </section>
        ))}
        <div className="dialog-actions">
          <Button
            label="添加工单"
            icon={ListPlus}
            onClick={() => {
              let n = 1;
              while (orders.some((o) => o.id === 'WO-' + n)) n++;
              setOrders((v) => [...v, { id: 'WO-' + n, quantity: 24, priority: 1, release: 0, due: 1800 }]);
            }}
          >
            添加工单
          </Button>
          <Button
            label="应用工单排程"
            onClick={() => {
              if (orders.some((o) => o.due < o.release)) {
                notify('交期需晚于可投料时间');
                return;
              }
              change((p) => {
                p.orders = orders;
                p.order = orders.length ? orders.reduce((v, o) => v + o.quantity, 0) : p.order;
              });
            }}
          >
            应用排程
          </Button>
        </div>
      </div>
    </details>
  );
}
