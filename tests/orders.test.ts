import test from 'node:test';
import assert from 'node:assert/strict';
import { demo, parseProject } from '../simulation-core/project';
import { Factory } from '../simulation-core/engine';
test('scheduling honors release dates and priority without exceeding order quantities', () => {
  const p = demo();
  p.order = 5;
  p.orders = [
    { id: 'later', quantity: 1, release: 80, due: 120, priority: 10 },
    { id: 'standard', quantity: 2, release: 0, due: 250, priority: 1 },
    { id: 'urgent', quantity: 2, release: 0, due: 180, priority: 8 },
  ];
  const f = new Factory(parseProject(JSON.stringify(p)));
  f.tick();
  assert.equal(f.state.events.at(-1)?.message, '投料 #1 · urgent');
  for (let i = 0; i < 64; i++) f.tick();
  assert.equal(f.state.issued?.['order-later'], undefined);
  for (let i = 0; i < 20; i++) {
    f.step();
    f.check();
  }
  assert.deepEqual(f.state.delivered, { 'order-urgent': 2, 'order-standard': 2, 'order-later': 1 });
  for (const o of p.orders) {
    const key = 'order-' + o.id;
    assert.equal(f.state.issued![key], o.quantity + (f.state.rejected?.[key] ?? 0));
  }
  assert.equal(f.state.good, 5);
});
