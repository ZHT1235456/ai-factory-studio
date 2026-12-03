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
import { closedLoopDemo, copy, device, parseProject, type Project } from '../simulation-core/project';
import { layoutContext } from '../simulation-core/layoutContext';
import { sceneState } from '../simulation-core/sceneState';
import { distance, support } from '../simulation-core/geometry';
import type { Weights } from '../simulation-core/model';
const weights = JSON.parse(readFileSync('experiments/circulation-v4-cpu/weights.json', 'utf8')) as Weights;

test('最后一件交付记下交期，无托盘的搬运车空返到起点后才收工', () => {
  const source = device('source', 'IN'),
    cart = device('agv', 'CART', 1.85, 0),
    sink = device('sink', 'OUT', 3.65, 20);
  cart.route = [
    [0, 0],
    [0, 20],
  ];
  const p: Project = {
    version: 1,
    seed: 1,
    name: '搬运车送货',
    order: 1,
    devices: [source, cart, sink],
    links: [
      [source.id, cart.id],
      [cart.id, sink.id],
    ],
  };
  for (const d of p.devices) d.failure = 0;
  const f = new Factory(parseProject(JSON.stringify(p)));
  assert.deepEqual(f.layout.issues, []);
  while (!f.state.good && f.state.t < 100) f.tick();
  const delivery = f.state.deliveredAt;
  assert.equal(delivery, f.state.t);
  assert.ok(f.state.units.CART.returnLeft! > 0);
  assert.equal(f.settled(), false);
  f.setStopped(cart.id, true);
  f.tick();
  const resumed = new Factory(f.p, f.get_state(), f.layout);
  resumed.setStopped(cart.id, false);
  while (!resumed.settled() && resumed.state.t < 120) resumed.tick();
  assert.equal(resumed.state.deliveredAt, delivery);
  assert.equal(resumed.settled(), true);
  assert.deepEqual(resumed.state.units.CART.position, [cart.x, cart.z]);
});

test('机器人向供给站送回最后一个托盘，退让结束后才允许投下一件或收工', () => {
  const source = device('source', 'IN'),
    sink = device('sink', 'OUT', 1.1, 0),
    arm = device('robot', 'ARM', 0.55, 1.22);
  source.width = sink.width = 1.1;
  source.depth = sink.depth = 0.8;
  source.palletCount = 1;
  arm.scale = 1.6;
  const p: Project = {
    version: 1,
    seed: 1,
    name: '单盘回送',
    order: 2,
    devices: [source, sink, arm],
    links: [[source.id, sink.id]],
    circuits: [{ kind: 'pallet', stops: [sink.id, arm.id, source.id] }],
  };
  for (const d of p.devices) d.failure = 0;
  const f = new Factory(parseProject(JSON.stringify(p)));
  assert.deepEqual(f.layout.issues, []);
  const withdrawals = new Set<number>();
  while (!f.settled() && f.state.t < 140) {
    const previousJob = f.state.units.ARM.job;
    const issued = f.state.created;
    f.tick();
    f.check();
    if (previousJob) assert.equal(f.state.created, issued);
    if (f.state.units.ARM.job && f.state.units.IN.queue.some((part) => part.id < 0)) {
      withdrawals.add(f.state.good);
      assert.equal(f.state.trayPools!.IN.length, 0);
      assert.equal(f.settled(), false);
    }
  }
  assert.deepEqual([...withdrawals], [1, 2]);
  assert.equal(f.settled(), true);
  assert.equal(f.state.units.ARM.job, undefined);
  assert.deepEqual(f.state.trayPools!.IN, [1]);
});

test('两道质检各自执行配置的返修上限，同件能经过两次独立返修和复检', () => {
  const source = device('source', 'IN'),
    sink = device('sink', 'OUT');
  source.width = sink.width = 1.1;
  source.depth = sink.depth = 0.8;
  const p: Project = {
    version: 1,
    seed: 1,
    name: '双质检回路',
    order: 1,
    devices: [source],
    links: [],
    circuits: [],
  };
  let previous = source;
  const append = (d: typeof source) => {
    const outlet = support(previous, 1),
      inlet = support(d, 0);
    d.x += outlet[0] - inlet[0];
    d.z += outlet[2] - inlet[2];
    p.links.push([previous.id, d.id]);
    p.devices.push(d);
    previous = d;
  };
  for (const i of [1, 2]) {
    if (i === 2) {
      const belt = device('conveyor', 'CV');
      belt.width = 6;
      append(belt);
    }
    const input = device('conveyor', 'IN-' + i),
      output = device('conveyor', 'OUT-' + i),
      machine = device('cnc', 'M-' + i),
      qc = device('inspection', 'QC-' + i);
    input.width = output.width = input.depth = output.depth = 0.6;
    machine.width = 1.25;
    qc.width = 0.5;
    qc.depth = 0.9;
    for (const d of [input, machine, qc, output]) append(d);
    const x = (support(input, 0)[0] + support(output, 1)[0]) / 2;
    const arm = device('robot', 'R-' + i, x, 1.22);
    arm.scale = 1.6;
    arm.yaw = 90;
    p.devices.push(arm);
    p.circuits!.push({
      kind: 'rework',
      stops: [qc.id, output.id, arm.id, input.id, machine.id, qc.id],
      station: machine.id,
      limit: 1,
      recoverable: 1,
    });
  }
  append(sink);
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
  }
  const f = new Factory(parseProject(JSON.stringify(p)));
  assert.deepEqual(f.layout.issues, []);
  f.inspectNext('QC-1', 'rework');
  f.inspectNext('QC-2', 'rework');
  while (f.state.reworks !== 1 && f.state.t < 150) f.tick();
  const current = f.get_state(),
    legacy = f.get_state();
  for (const u of Object.values(legacy.units))
    for (const part of u.active ? [...u.queue, u.active] : u.queue) delete part.reworkByInspection;
  for (const snapshot of [current, legacy, { ...legacy, events: [] }]) {
    const resumed = new Factory(f.p, snapshot, f.layout);
    while (!resumed.settled() && resumed.state.t < 400) {
      resumed.tick();
      resumed.check();
    }
    const { created, good, reworks, scrap, events } = resumed.state;
    assert.deepEqual([created, good, reworks, scrap], [1, 1, 2, 0]);
    assert.deepEqual(
      events.filter((e) => e.message === '返修复检 #1 · 通过').map((e) => e.id),
      ['QC-1', 'QC-2'],
    );
  }
});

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
  for (let i = 0; i < 1800 && !f.settled(); i++) {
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

test('返修车在供给站外停机时用可用托盘继续投料，恢复后优先接回原件', () => {
  const p = closedLoopDemo();
  p.devices[0].palletCount = 32;
  p.devices[0].cycle = 1;
  for (const d of p.devices) {
    d.quality = 1;
    d.failure = 0;
  }
  const f = new Factory(p),
    cart = f.state.units['AGV-RT'];
  f.inspectNext('QC-01', 'rework');
  while (f.state.t < 350 && !(cart.active?.nextStops?.[0] === 'IN-01' && !cart.remaining)) f.tick();
  assert.equal(cart.active?.id, 1);
  const issued = f.state.created;
  f.setStopped('AGV-RT', true);
  while (f.state.t < 400 && f.state.created === issued) f.tick();
  assert.ok(f.state.created > issued);
  assert.equal(cart.active?.id, 1);
  f.setStopped('AGV-RT', false);
  while (f.state.t < 2200 && !f.settled()) {
    f.tick();
    f.check();
  }
  assert.equal(f.settled(), true);
  assert.deepEqual(
    [f.state.created, f.state.good, f.state.scrap, f.state.reworks, f.state.trayPools!['IN-01'].length],
    [20, 20, 0, 1, 32],
  );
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
