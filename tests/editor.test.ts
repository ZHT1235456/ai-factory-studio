import assert from 'node:assert/strict';
import test from 'node:test';
import { machineTendingDemo } from '../simulation-core/project';

// These editor operations post a reload to a worker. Only the project they send is under test here.
Object.defineProperty(globalThis, 'Worker', { value: class { postMessage() {} } });
const { adopt, duplicate, get, set, undo } = await import('../frontend/src/editor/store');

test('复制完整产线时保留空盘回路、返修工位和内部连接，撤销和重做均可还原', () => {
  const p = machineTendingDemo();
  const selected = [...new Set(p.circuits!.flatMap((c) => c.stops))];
  adopt(p);
  set({ selected });
  duplicate();
  const ids = new Map(selected.map((id, i) => [id, get().selected[i]]));
  const copies = get().p.circuits!.slice(p.circuits!.length);
  assert.deepEqual(copies, p.circuits!.map((c) => ({
    ...c, stops: c.stops.map((id) => ids.get(id)), ...(c.kind === 'rework' ? { station: ids.get(c.station) } : {}),
  })));
  for (const [from, to] of p.links.filter(([a, b]) => ids.has(a) && ids.has(b)))
    assert.ok(get().p.links.some(([a, b]) => a === ids.get(from) && b === ids.get(to)));
  undo();
  assert.deepEqual(get().p, p);
  undo(true);
  assert.deepEqual(get().p.circuits!.slice(2), copies);

  adopt(p);
  set({ selected: ['QC-01', 'CNC-02'] });
  duplicate();
  assert.deepEqual(get().p.circuits, p.circuits);
});

test('复制超出坐标上限时保留原项目、选区和撤销栈', () => {
  const p = machineTendingDemo();
  const d = p.devices[0];
  d.x = 500;
  adopt(p);
  set({ selected: [d.id] });
  duplicate();
  assert.equal(get().p, p);
  assert.deepEqual(get().selected, [d.id]);
  assert.deepEqual(get().past, []);
});
