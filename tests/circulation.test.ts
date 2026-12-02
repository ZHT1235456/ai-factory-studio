import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Factory } from '../simulation-core/engine';
import {
  acceptanceLine,
  compareDispatch,
  controlledTick,
  enableDispatch,
  windowClock,
} from '../simulation-core/dispatch';
import { closedLoopDemo, copy, parseProject } from '../simulation-core/project';
import { layoutContext } from '../simulation-core/layoutContext';
import { sceneState } from '../simulation-core/sceneState';
import { distance } from '../simulation-core/geometry';
import type { Weights } from '../simulation-core/model';
const weights = JSON.parse(readFileSync('experiments/circulation-v4-cpu/weights.json', 'utf8')) as Weights;

test('回程输送带保持原盘与工件编号，返修次数用完后才报废补料', () => {
  const p = parseProject(readFileSync('examples/belt-return.aifactory', 'utf8'));
  p.order = 1;
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
  }
  const f = new Factory(p),
    visited = new Set<string>();
  assert.deepEqual(f.layout.issues, []);
  f.inspectNext('QC', 'rework');
  let forceSecond = false;
  for (let t = 0; t < 600 && !f.settled(); t++) {
    f.tick();
    f.check();
    for (const [id, u] of Object.entries(f.state.units)) {
      if (u.active?.id === 1 && u.active.reworkStation) visited.add(id);
    }
    if (f.state.reworks && !forceSecond) {
      f.inspectNext('QC', 'rework');
      forceSecond = true;
    }
  }
  for (const id of ['OUT', 'RT-1', 'RT-3', 'RT-5', 'IN', 'CNC']) assert.ok(visited.has(id), id);
  assert.deepEqual([f.state.created, f.state.good, f.state.scrap, f.state.reworks], [2, 1, 1, 1]);
  assert.ok(f.settled());
});

test('两种策略从同一快照交付 20 件，补回报废件，收齐所有托盘', () => {
  const f = acceptanceLine(),
    start = f.get_state();
  assert.deepEqual(f.layout.issues, []);
  for (const r of compareDispatch(f, weights, windowClock(f, weights), true)) {
    assert.equal(r.settled, true);
    assert.deepEqual([r.created, r.good, r.scrap, r.reworks, r.wip, r.freeTrays], [21, 20, 1, 1, 0, 6]);
    assert.ok(r.delivery! < r.end && r.kWh > 0);
    assert.equal(r.windows > 0, r.automatic);
  }
  assert.deepEqual(start, f.state);
});

test('停回程车耗尽有限盘，恢复后原盘实际到达；中途回放保持盘号与工件身份', () => {
  const f = acceptanceLine();
  f.setStopped('AGV-RT', true);
  for (let i = 0; i < 430; i++) {
    f.tick();
    f.check();
  }
  assert.equal(f.state.created, 6);
  assert.equal(f.state.trayPools!['IN-01'].length, 0);
  assert.match(f.state.units['IN-01'].reason!, /回程托盘/);
  f.setStopped('AGV-RT', false);
  f.tick();
  assert.equal(f.state.created, 6);
  const b = new Factory(f.p, f.get_state(), f.layout);
  for (let i = 0; i < 750 && !f.settled(); i++) {
    const before = f.get_state();
    f.tick();
    b.tick();
    f.check();
    const start = sceneState(f.p, f.layout, before),
      end = sceneState(f.p, f.layout, f.state);
    const first = sceneState(f.p, f.layout, f.state, before, 0),
      last = sceneState(f.p, f.layout, f.state, before, 1);
    assert.equal(end.parts.size, f.metrics().wip);
    assert.equal(end.trays.size, 6);
    for (const [id, t] of start.trays) assert.ok(distance(t.point, first.trays.get(id)!.point) < 1e-5);
    for (const [id, t] of end.trays) assert.ok(distance(t.point, last.trays.get(id)!.point) < 1e-5);
  }
  assert.deepEqual(f.state, b.state);
  assert.equal(f.state.good, 20);
});

test('移动回程端口不能远程入库；移除返修工位的回路无法保存', () => {
  const p = closedLoopDemo();
  assert.deepEqual(parseProject(JSON.stringify(p)), p);
  const invalid = copy(p);
  invalid.circuits![1].stops.splice(-3, 1);
  assert.throws(() => parseProject(JSON.stringify(invalid)), /返修/);
  p.devices.find((d) => d.id === 'AGV-RT')!.route.at(-1)![0] -= 0.4;
  const f = new Factory(p);
  assert.ok(f.layout.issues.some((i) => i.devices.includes('AGV-RT')));
  for (let t = 0; t < 500; t++) {
    f.tick();
    f.check();
  }
  assert.equal(f.state.created, 6);
  assert.equal(f.state.trayPools!['IN-01'].length, 0);
});

test('自动调度只执行首窗；回放复现决策，手动接管取消未完成的预测', () => {
  const f = acceptanceLine(),
    c = windowClock(f, weights),
    ctx = layoutContext(f.p, f.layout);
  for (let i = 0; i < 41; i++) controlledTick(f, weights, ctx, c);
  const b = new Factory(f.p, f.get_state(), f.layout),
    d = copy(c);
  for (let i = 0; i < 55; i++) {
    controlledTick(f, weights, ctx, c);
    controlledTick(b, weights, ctx, d);
  }
  assert.deepEqual(f.state, b.state);
  assert.equal(f.state.dispatch!.last!.t, 84);
  assert.equal(f.state.dispatch!.last!.actual, f.state.lastGood);
  enableDispatch(f, false);
  f.state.action = [0.4, 0.85, 0.35];
  for (let i = 0; i < 30; i++) controlledTick(f, weights, ctx, c);
  assert.deepEqual(f.state.action, [0.4, 0.85, 0.35]);
  assert.equal(f.state.dispatch?.current, undefined);
});
