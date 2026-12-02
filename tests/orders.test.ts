import test from 'node:test';
import assert from 'node:assert/strict';
import { closedLoopDemo, demo, parseProject, scheduledOrders } from '../simulation-core/project';
import { Factory, orderCounts } from '../simulation-core/engine';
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

test('运行中改单保留在制品、托盘和设备状态，新单按投料时间执行，收工后可追加', () => {
  const p = closedLoopDemo();
  for (const d of p.devices) {
    d.quality = 1;
    d.failure = 0;
  }
  const f = new Factory(p);
  while (!f.state.good && f.state.t < 500) f.tick();
  const snap = f.get_state(),
    original = f.p.orders![0];
  const { good, wip } = orderCounts(f.p, snap, original.id);
  assert.ok(good > 0 && wip > 0);
  const release = snap.t + 120;
  f.reviseOrders([
    { ...original, quantity: good + wip },
    { ...original, id: 'RUSH', quantity: 2, priority: 10, release, due: release + 100 },
  ]);
  assert.deepEqual(f.state.units, snap.units);
  assert.deepEqual(f.state.trayPools, snap.trayPools);
  for (const k of ['t', 'rng', 'energy', 'created', 'good', 'scrap'] as const)
    assert.equal(f.state[k], snap[k]);
  assert.equal(f.loopObservation()[25], wip + 2);
  while (f.state.t < release - 1) {
    f.tick();
    f.check();
  }
  assert.equal(f.state.issued?.['order-RUSH'], undefined);
  for (let i = 0; !f.settled() && i < 1200; i++) {
    f.tick();
    f.check();
  }
  assert.equal(f.settled(), true);
  assert.equal(f.state.delivered?.['order-RUSH'], 2);
  assert.equal(f.state.good, good + wip + 2);
  const firstDelivery = f.state.deliveredAt!;
  f.reviseOrders([...f.p.orders!, { ...original, id: 'NEXT', quantity: 1 }]);
  assert.equal(f.state.deliveredAt, undefined);
  assert.equal(f.settled(), false);
  for (let i = 0; !f.settled() && i < 600; i++) {
    f.tick();
    f.check();
  }
  assert.equal(f.state.delivered?.['order-NEXT'], 1);
  assert.ok(f.state.deliveredAt! > firstDelivery && f.settled());
});

test('插单与调整优先级从下一件投料起生效，同优先级按新交期选择', () => {
  const p = demo(),
    f = new Factory(p);
  const normal = { id: 'A', quantity: 6, priority: 1, release: 0, due: 1000 };
  f.reviseOrders([normal]);
  f.tick();
  const early = { ...normal, id: 'B', priority: 2, due: 800 };
  f.reviseOrders([{ ...normal, priority: 2 }, early]);
  while (f.state.created < 2 && f.state.t < 150) f.tick();
  assert.equal(f.state.issued?.['order-B'], 1);
  f.reviseOrders([{ ...normal, due: 100, priority: 2 }, early]);
  while (f.state.created < 3 && f.state.t < 250) f.tick();
  assert.equal(f.state.issued?.['order-A'], 2);
  assert.equal(f.state.issued?.['order-B'], 1);
  f.check();
});

test('工单校验整批生效，已投料工单不能改号或删去，减单须容纳已交付和在制数量', () => {
  const f = new Factory(closedLoopDemo());
  for (let i = 0; i < 40; i++) f.tick();
  const o = f.p.orders![0],
    snap = f.get_state(),
    plan = structuredClone(f.p);
  assert.ok(snap.created >= 2);
  for (const [orders, reason] of [
    [[{ ...o, quantity: 1 }], /目标至少/],
    [[{ ...o, id: 'NEW' }], /保留原工单号/],
    [[o, o], /重复/],
    [[o, { ...o, id: 'NEW', release: 3000 }], /交期/],
    [[o, { ...o, id: 'NEW', quantity: 1000000 }], /合计/],
    [[], /请保留/],
  ] as const) {
    assert.throws(() => f.reviseOrders([...orders]), reason);
    assert.deepEqual(f.get_state(), snap);
    assert.deepEqual(f.p, plan);
  }
});

test('旧版单一数量项目可在线拆单，迁移报废、合格和在制明细，并保留工件号', () => {
  const p = demo();
  for (const d of p.devices) {
    d.quality = 1;
    d.failure = 0;
  }
  const f = new Factory(p);
  f.inspectNext('QC-01', 'scrap');
  while ((!f.state.scrap || !f.state.good) && f.state.t < 1000) f.tick();
  assert.ok(f.state.scrap && f.state.good && f.metrics().wip);
  const snap = f.get_state(),
    o = scheduledOrders(p)[0];
  f.reviseOrders([
    { ...o, quantity: snap.created - snap.scrap },
    { ...o, id: 'B', quantity: 2 },
  ]);
  assert.deepEqual(orderCounts(f.p, f.state, o.id), {
    issued: snap.created,
    good: snap.good,
    scrap: snap.scrap,
    wip: snap.created - snap.good - snap.scrap,
  });
  for (const [id, u] of Object.entries(f.state.units)) {
    const items = u.active ? [u.active, ...u.queue] : u.queue;
    const old = snap.units[id];
    assert.deepEqual(
      items.map((p) => p.id),
      (old.active ? [old.active, ...old.queue] : old.queue).map((p) => p.id),
    );
    for (const part of items) assert.equal(part.order, o.id);
  }
  f.check();
  assert.deepEqual(new Factory(f.p, f.state).state, f.state);
});
