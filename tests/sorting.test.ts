import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptanceLine, forecastLimits } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import { distance, local, partHalfHeight, scales } from '../simulation-core/geometry';
import { crossLineDemo, device, parseProject, sortingDemo, specs } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';
import { transferStroke } from '../simulation-core/transferTable';
import { deviceAsset } from './deviceAsset';
import { bindMotion } from '../frontend/src/procedural/motion';

function until(f: Factory, ready: () => boolean, limit = 3000) {
  for (let i = 0; i < limit && !ready(); i++) {
    f.tick();
    f.check();
  }
  assert.ok(ready(), '未在限定时间内到达预期状态 ' + f.state.t);
}
test('双支线用独立分流和汇流台，精镗、返修、报废补投及原盘回仓完整', () => {
  const f = acceptanceLine(sortingDemo()),
    u = f.state.units;
  assert.deepEqual(f.layout.issues, []);
  f.inspectNext('QC-01', 'rework');
  let parallel = 0,
    overlap = 0,
    injected = false;
  const finished = new Set<number>(),
    classified = new Set<number>();
  while (f.state.t < 2700 && !f.settled()) {
    if (f.state.reworks && !injected) {
      f.inspectNext('QC-01', 'scrap');
      injected = true;
    }
    const prior = f.get_state();
    f.tick();
    f.check();
    if (['CNC-02', 'CNC-03'].every((id) => u[id].active && u[id].remaining > 0)) parallel++;
    if (u['TR-01'].active && u['TR-02'].active) overlap++;
    const id = prior.units['TR-01'].active?.id;
    if (id && JSON.stringify(prior.units['TR-01'].sorted) !== JSON.stringify(u['TR-01'].sorted)) {
      assert.ok(!classified.has(id));
      classified.add(id);
    }
    const part = u['QC-01'].active;
    if (part && part.id > 0) {
      assert.ok(part.frontMachined && part.finishMachined, JSON.stringify(part));
      finished.add(part.id);
    }
  }
  assert.ok(f.settled() && parallel && overlap);
  assert.deepEqual(
    [f.state.good, f.state.scrap, f.state.reworks, classified.size, finished.size, u['TR-02'].completed],
    [20, 1, 1, 21, 21, 22],
  );
  assert.deepEqual([...f.state.trayPools!['IN-01']].sort(), [1, 2, 3, 4, 5, 6]);
});
test('顶升链托住横移载荷，移载停机冻结姿态，回放与交接端连续', () => {
  const p = crossLineDemo();
  for (const o of p.orders!) o.sortDestinations = { 'TR-01': 'LANE-02' };
  const f = acceptanceLine(p),
    unit = f.state.units['TR-01'],
    d = f.p.devices[0];
  const mesh = deviceAsset(d),
    draw = bindMotion(mesh, d);
  let middle = false,
    finished = false;
  for (let i = 0; i < 300 && !finished; i++) {
    const prev = f.get_state(),
      prevScene = sceneState(p, f.layout, prev);
    f.tick();
    f.check();
    const now = sceneState(p, f.layout, f.state);
    for (const [id, before] of prevScene.parts) {
      const after = now.parts.get(id);
      if (!after || !(before.owner === d.id || after.owner === d.id)) continue;
      const start = sceneState(p, f.layout, f.state, prev, 0).parts.get(id)!;
      const end = sceneState(p, f.layout, f.state, prev, 1).parts.get(id)!;
      assert.ok(distance(start.point, before.point) < 1e-6 && distance(end.point, after.point) < 1e-6);
      if (before.owner === d.id && after.owner !== d.id) finished = middle;
    }
    if (unit.active?.entry && unit.exit && !middle) {
      const path = transferStroke(d, unit.active.entry, unit.exit, 1 - unit.remaining / unit.duration);
      if (path.label === '横移到道') {
        middle = true;
        const part = now.parts.get(unit.active.id)!;
        assert.ok(distance(part.point, path.point) < 1e-8);
        draw(now.stations[d.id]);
        const lift = mesh.getObjectByName('liftChains')!;
        const [, sy] = scales(d);
        assert.ok(Math.abs(local(d, part.point)[1] - (0.857 + lift.position.y + partHalfHeight / sy)) < 1e-6);
        const fork = new Factory(f.p, f.get_state(), f.layout);
        const stale = fork.get_state();
        stale.units[d.id].exit![2] += 0.5;
        assert.throws(() => fork.set_state(stale), /移载行程/);
        assert.deepEqual(fork.get_state(), f.get_state());
        fork.setStopped(d.id, true);
        fork.tick();
        assert.deepEqual(sceneState(p, f.layout, fork.state).parts.get(part.id)!.point, part.point);
        assert.deepEqual(fork.state.units[d.id].exit, unit.exit);
      }
    }
  }
  assert.ok(middle && finished);
});
test('锁定出口之后改单或停机，不能把同一托盘改送另一条线，预测按剩余可达工单收紧', () => {
  const p = sortingDemo(),
    o = p.orders![0];
  p.order = o.quantity = 2;
  o.sortDestinations = { 'TR-01': 'B-IN' };
  const f = acceptanceLine(p),
    table = f.state.units['TR-01'];
  f.setStopped('CNC-02', true);
  until(f, () => table.active?.transferTo === 'B-IN');
  f.reviseOrders([{ ...o, sortDestinations: { 'TR-01': 'A-IN' } }]);
  assert.ok(forecastLimits(f, 4).every((l) => l.deliverable === 1));
  f.setStopped('B-IN', true);
  const remaining = table.remaining;
  for (let i = 0; i < 8; i++) f.tick();
  assert.equal(table.remaining, remaining);
  assert.equal(table.active?.transferTo, 'B-IN');
  assert.ok(forecastLimits(f, 4).every((l) => l.deliverable === 0));
  f.setStopped('B-IN', false);
  f.setStopped('CNC-02', false);
  until(f, () => f.settled());
  assert.deepEqual(table.sorted, { 'B-IN': 1, 'A-IN': 1 });
});
test('两条来料的工单从四种路径到指定出口，分流计数只在交接时入账', () => {
  const f = acceptanceLine(crossLineDemo()),
    table = f.state.units['TR-01'],
    pairs = new Set<string>(),
    deliveries = new Map<string, string>();
  assert.deepEqual(f.layout.issues, []);
  for (let i = 0; i < 600 && !f.settled(); i++) {
    f.tick();
    f.check();
    const part = table.active;
    if (part?.entry) pairs.add(Math.sign(part.entry[2]) + '/' + part.transferTo);
    for (const id of ['OUT-01', 'OUT-02']) {
      const p = f.state.units[id].active;
      if (p) deliveries.set(p.order!, id);
    }
  }
  assert.equal(pairs.size, 4);
  assert.deepEqual(Object.fromEntries(deliveries), { 'WO-A': 'OUT-01', 'WO-B': 'OUT-02' });
  assert.deepEqual(table.sorted, { 'LANE-01': 6, 'LANE-02': 6 });
  assert.ok(f.settled());
});
test('旧自建项目保留工单并转换为真实辊道端口，偏离台面的连接不能隔空交付', () => {
  const input = device('source', 'IN', -2.1),
    out = device('sink', 'OUT', 2.05);
  const legacy = {
    version: 1,
    seed: 609,
    name: '试制线',
    order: 2,
    devices: [input, { ...device('transfer', 'RB-05'), kind: 'robot', sorting: true }, out],
    links: [
      ['IN', 'RB-05'],
      ['RB-05', 'OUT'],
    ],
    orders: [
      { id: 'B', priority: 1, release: 0, due: 300, quantity: 2, sortDestinations: { 'RB-05': 'OUT' } },
    ],
  };
  const p = parseProject(JSON.stringify(legacy));
  assert.ok(!('robot' in specs));
  assert.deepEqual(p.orders![0].sortDestinations, { 'TR-05': 'OUT' });
  const f = acceptanceLine(p);
  assert.deepEqual(f.layout.issues, []);
  until(f, () => f.settled());
  assert.equal(f.state.good, 2);
  assert.deepEqual(parseProject(JSON.stringify(p)), p);
  p.devices.find((d) => d.id === 'OUT')!.z += 2;
  const broken = acceptanceLine(p);
  assert.ok(broken.layout.issues.length);
  for (let i = 0; i < 100; i++) broken.tick();
  assert.equal(broken.state.good, 0);
});
