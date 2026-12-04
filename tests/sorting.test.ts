import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptanceLine, forecastLimits } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import { keyOfPlan, selectedPlan } from '../simulation-core/armMotion';
import { crossLineDemo, parseProject, sortingCells, sortingDemo } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';
import { distance } from '../simulation-core/geometry';

const arm = 'RB-01',
  a = 'CNC-02',
  b = 'CNC-03';
function advance(f: Factory, condition: () => boolean, limit = 1000) {
  for (let i = 0; i < limit && !condition(); i++) {
    f.tick();
    f.check();
  }
  assert.ok(condition(), '等待超时 ' + f.state.t);
}
test('共享机械臂逐件确认分拣交接，两条加工支线并行，返修与空盘维持原工艺', () => {
  const f = acceptanceLine(sortingDemo()),
    u = f.state.units;
  assert.deepEqual(f.layout.issues, []);
  assert.equal(Object.keys(f.layout.plans).length, 4);
  f.inspectNext('QC-01', 'rework');
  let overlap = 0,
    sawRepair = false,
    scrapQueued = false;
  const assigned = new Map<number, string>();
  for (let t = 0; t < 3100 && !f.settled(); t++) {
    if (f.state.reworks && !scrapQueued) {
      f.inspectNext('QC-01', 'scrap');
      scrapQueued = true;
    }
    const prev = f.get_state();
    f.tick();
    f.check();
    const j = u[arm].job,
      plan = j && selectedPlan(f.layout.plans[keyOfPlan(arm, j.from, j.to)], j.variant);
    if ([a, b].every((id) => u[id].active && u[id].remaining > 0)) overlap++;
    if (j && plan?.task === 'load' && j.elapsed === plan.releaseAt) {
      const ids = Object.values(u)
        .flatMap((s) => [...s.queue, ...(s.active ? [s.active] : [])])
        .filter((p) => p.id === j.partId);
      assert.equal(ids.length, 1);
      if (ids[0].reworkStation) {
        assert.equal(j.to, a);
        sawRepair = true;
        assert.deepEqual(u[arm].sorted, prev.units[arm].sorted);
      } else {
        assert.ok(!assigned.has(j.partId));
        assigned.set(j.partId, j.to);
        assert.equal(u[arm].sorted?.[j.to], (prev.units[arm].sorted?.[j.to] ?? 0) + 1);
      }
    }
  }
  assert.ok(overlap > 0 && sawRepair && f.settled());
  assert.equal(new Set(assigned.values()).size, 2);
  assert.deepEqual(
    [assigned.size, f.state.good, f.state.scrap, f.state.reworks, f.state.trayPools!['IN-01'].length],
    [21, 20, 1, 1, 6],
  );
});

test('取件途中工位停机，空爪沿原轨迹退出后改投另一支线，回放姿态与计数连续', () => {
  const p = sortingDemo();
  p.order = p.orders![0].quantity = 1;
  const f = acceptanceLine(p),
    u = f.state.units;
  advance(f, () => !!u[arm].job && u[arm].job!.elapsed === 2);
  const j = u[arm].job!,
    target = j.to,
    other = target === a ? b : a;
  const plan = f.layout.plans[keyOfPlan(arm, j.from, target)];
  assert.ok(j.elapsed < plan.gripAt);
  const initial = f.get_state(),
    before = sceneState(f.p, f.layout, initial);
  f.setStopped(target, true);
  f.tick();
  assert.equal(u[arm].job?.retreat, true);
  assert.equal(u['CNC-01'].active?.id, 1);
  assert.equal(u[arm].sorted, undefined);
  const retreat = f.get_state(),
    from = sceneState(f.p, f.layout, retreat),
    fork = new Factory(f.p, retreat, f.layout);
  f.tick();
  fork.tick();
  assert.deepEqual(f.state, fork.state);
  assert.equal(u[arm].job, undefined);
  const mid = sceneState(f.p, f.layout, f.state, retreat, 0.5);
  const end = sceneState(f.p, f.layout, f.state);
  assert.deepEqual(
    sceneState(f.p, f.layout, f.state, retreat, 0).stations[arm].joints,
    from.stations[arm].joints,
  );
  assert.deepEqual(
    sceneState(f.p, f.layout, f.state, retreat, 1).stations[arm].joints,
    end.stations[arm].joints,
  );
  assert.ok(distance(mid.parts.get(1)!.point, before.parts.get(1)!.point) < 1e-8);
  advance(f, () => f.settled());
  assert.deepEqual(u[arm].sorted, { [other]: 1 });
});

test('定向工单等待指定线，改单只影响未预约的工件，世界模型按工单约束可交付量', () => {
  const p = sortingDemo(),
    order = p.orders![0];
  p.order = order.quantity = 2;
  order.sortDestinations = { [arm]: a };
  const f = acceptanceLine(p),
    u = f.state.units;
  f.setStopped(a, true);
  advance(f, () => f.state.t === 110);
  const waiting = f.get_state().units[arm];
  assert.equal(waiting.sorted, undefined);
  assert.equal(waiting.job, undefined);
  assert.ok(forecastLimits(f, 4).every((x) => x.deliverable === 0));
  f.reviseOrders([{ ...order, sortDestinations: { [arm]: b } }]);
  advance(f, () => u[arm].job?.to === b);
  f.reviseOrders([{ ...order, sortDestinations: { [arm]: a } }]);
  assert.equal(f.get_state().units[arm].active, null);
  assert.ok(forecastLimits(f, 4).every((x) => x.deliverable === 1));
  advance(f, () => !!u[arm].active);
  const held = u[arm].active!.id;
  const elapsed = u[arm].job!.elapsed;
  f.setStopped(b, true);
  f.setStopped(a, false);
  for (let i = 0; i < 8; i++) f.tick();
  f.check();
  assert.equal(u[arm].active?.id, held);
  assert.equal(u[arm].job?.elapsed, elapsed);
  assert.equal(u[arm].job?.to, b);
  assert.ok(forecastLimits(f, 4).every((x) => x.deliverable === 1));
  f.setStopped(a, true);
  f.setStopped(b, false);
  advance(f, () => u[arm].sorted?.[b] === 1);
  assert.deepEqual(u[arm].sorted, { [b]: 1 });
  assert.ok(forecastLimits(f, 4).every((x) => x.deliverable === 1));
  f.setStopped(a, false);
  advance(f, () => f.settled());
  assert.deepEqual(u[arm].sorted, { [b]: 1, [a]: 1 });
});

test('两条独立来料线交叉分拣到两条质检线，物理出口及工单对应一致', () => {
  const p = crossLineDemo(),
    f = acceptanceLine(parseProject(JSON.stringify(p)));
  const inlets = new Set(),
    pairs = new Set(),
    fates = new Map<string, string>();
  assert.deepEqual(f.layout.issues, []);
  assert.equal(Object.keys(f.layout.plans).length, 4);
  assert.equal(sortingCells(p)[0].lanes.length, 2);
  for (let i = 0; i < 600 && !f.settled(); i++) {
    f.tick();
    f.check();
    const u = f.state.units,
      j = u[arm].job;
    if (j && u[arm].active) {
      const order = u[arm].active!.order!;
      const expected = p.orders!.find((o) => o.id === order)!.sortDestinations![arm];
      assert.equal(j.to, expected);
      inlets.add(j.from);
      pairs.add(j.from + '/' + j.to);
    }
    for (const id of ['OUT-01', 'OUT-02']) if (u[id].active) fates.set(u[id].active!.order!, id);
  }
  assert.deepEqual([...inlets].sort(), ['FEED-01', 'FEED-02']);
  assert.equal(pairs.size, 4);
  assert.deepEqual(Object.fromEntries(fates), { 'WO-A': 'OUT-01', 'WO-B': 'OUT-02' });
  assert.deepEqual(f.state.units[arm].sorted, { 'LANE-01': 6, 'LANE-02': 6 });
  assert.ok(f.settled());
  p.orders![0].sortDestinations = { [arm]: 'OUT-02' };
  assert.throws(() => parseProject(JSON.stringify(p)), /分拣去向/);
});
