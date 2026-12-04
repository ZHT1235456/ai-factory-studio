import test from 'node:test';
import assert from 'node:assert/strict';
import { Factory } from '../simulation-core/engine';
import { parseProject, sortingDemo, spacerDemo } from '../simulation-core/project';
import { gaugeSpacer, grindSpacer, type Spacer } from '../simulation-core/spacers';
import { predictSpacer, spacerInput, supportsSpacerForecast } from '../simulation-core/spacerForecast';
import { compareSpacerRush } from '../simulation-core/spacerTrial';
import { sceneState } from '../simulation-core/sceneState';
import weights from '../experiments/spacer-jepa-cpu/weights.json';
import metrics from '../experiments/spacer-jepa-cpu/metrics.json';

function until(f: Factory, done: () => boolean, limit = 4000) {
  for (let i = 0; !done() && i < limit; i++) {
    f.tick();
    f.check();
  }
  assert.ok(done(), '未到预期工况 ' + f.state.t);
}
test('隔圈工单的图号、前置关系和原有通用项目按文件保存和恢复', () => {
  const p = spacerDemo();
  assert.deepEqual(parseProject(JSON.stringify(p)), p);
  const base = p.orders![0],
    rush = { ...base, id: 'R', drawing: 'GS-370' as const, afterOrder: base.id };
  const f = new Factory(p);
  f.reviseOrders([base, rush]);
  f.tick();
  assert.throws(() => f.reviseOrders([{ ...base, drawing: 'GS-370' }, rush]), /图号/);
  assert.throws(() => f.reviseOrders([{ ...base, afterOrder: 'R' }, rush]), /循环/);
  assert.throws(() => f.reviseOrders([base, { ...rush, afterOrder: 'missing' }]), /前置/);
  assert.equal(parseProject(JSON.stringify(sortingDemo())).product, undefined);
  const disconnected = spacerDemo();
  disconnected.links = disconnected.links.filter(([a]) => a !== 'TR-02');
  assert.equal(supportsSpacerForecast(disconnected), false);
  assert.throws(
    () => parseProject(JSON.stringify({ ...p, orders: [{ ...base, drawing: 'missing' }] })),
    /图号/,
  );
  until(f, () => f.state.good === base.quantity);
  assert.equal(f.state.issued?.['order-R'] ?? 0, 0);
  until(f, () => f.settled());
  assert.equal(f.state.delivered?.['order-R'], rush.quantity);
});
test('换型独占设备并使用仿真秒，故障冻结倒计时，回放保留已装规格', () => {
  const p = spacerDemo();
  p.orders![0].drawing = 'GS-370';
  const f = new Factory(p),
    id = 'CNC-02',
    u = f.state.units[id];
  until(f, () => !!u.setup);
  f.setStopped(id, true);
  const left = u.setup!.left;
  f.tick();
  f.tick();
  assert.equal(u.setup!.left, left);
  assert.equal(u.active, null);
  assert.equal(u.queue[0].spacer?.drawing, 'GS-370');
  const bad = f.get_state();
  bad.units[id].queue[0].spacer!.drawing = 'GS-350';
  assert.throws(() => f.set_state(bad), /工单图号/);
  assert.equal(f.state.units[id], u);
  const damagedTimer = f.get_state();
  damagedTimer.units[id].setup!.left = 999;
  assert.throws(() => f.set_state(damagedTimer), /换型/);
  const clone = new Factory(f.p, f.get_state());
  f.setStopped(id, false);
  clone.setStopped(id, false);
  for (let i = 0; i < left; i++) {
    f.tick();
    clone.tick();
  }
  assert.equal(u.setup, undefined);
  assert.equal(u.setupTicks, 36);
  assert.equal(u.toolDrawing, 'GS-370');
  assert.deepEqual(f.get_state(), clone.get_state());
});
test('按公差测厚、厚件返磨、薄件隔离，同一编号复检且六只空盘回仓', () => {
  const piece: Spacer = { drawing: 'GS-350', thickness: 3512 };
  assert.equal(gaugeSpacer(piece, 0.5, true), '合格');
  piece.thickness = 3513;
  assert.equal(gaugeSpacer(piece, 0.5, true), '返磨');
  piece.thickness = 3487;
  assert.equal(gaugeSpacer(piece, 0.5, true), '隔离');
  grindSpacer(piece, 'm', 1, 0.5, 0.5);
  assert.equal(piece.thickness, 3487);
  const p = spacerDemo();
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
  }
  const f = new Factory(p);
  f.inspectNext('QC-01', 'rework');
  until(f, () => !!f.state.readings?.length);
  const first = f.state.readings![0];
  assert.equal(first.result, '返磨');
  until(f, () => f.state.readings!.some((r) => r.id === first.id && r.passes === 2 && r.result === '合格'));
  f.inspectNext('QC-01', 'scrap');
  until(f, () => f.state.units['QC-01'].rejectLeft === 3);
  const qc = f.state.units['QC-01'],
    item = qc.active!,
    tray = item.tray!;
  const frame = sceneState(p, f.layout, f.state),
    carrier = frame.trays.get(tray)!.point;
  f.tick();
  const next = sceneState(p, f.layout, f.state);
  assert.deepEqual(next.trays.get(tray)!.point, carrier);
  assert.ok(next.parts.get(item.id)!.point[2] > frame.parts.get(item.id)!.point[2]);
  until(f, () => f.settled());
  assert.equal(f.state.good, 20);
  assert.equal(f.state.scrap, 1);
  assert.equal(f.state.units['QC-01'].isolated, 1);
  assert.equal(f.state.trayPools!['IN-01'].length, 6);
});
test('浏览器权重的逐图号读数与留出样本的独立 PyTorch 推理一致', () => {
  const p = metrics.parity_sample;
  const pred = predictSpacer(weights, p);
  const total = [0, 0];
  pred.bins.forEach((row, i) =>
    row.forEach((value, j) => {
      const expect = Math.min(p.raw[2 * i + j], p.caps[i][j] - total[j]);
      total[j] += expect;
      assert.ok(Math.abs(value - expect) < 2e-5);
    }),
  );
  for (const [i, value] of pred.queues.entries()) assert.ok(Math.abs(value - p.raw[8 + i]) < 2e-5);
  const f = new Factory(spacerDemo());
  const start = spacerInput(f);
  assert.deepEqual(predictSpacer(weights, start).bins, [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
  until(f, () => f.settled());
  assert.deepEqual(predictSpacer(weights, spacerInput(f)), {
    bins: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
    queues: [0, 0],
  });
});
test('同一快照插单对照不推进工作台，急单交付与能耗取自两次完整复演', () => {
  const f = new Factory(spacerDemo());
  until(f, () => f.state.good === 10);
  const before = f.get_state(),
    original = structuredClone(f.p.orders);
  const trial = compareSpacerRush(weights, f);
  assert.deepEqual(before, f.get_state());
  assert.deepEqual(original, f.p.orders);
  assert.equal(trial.t, before.t);
  assert.equal(trial.good, 10);
  assert.ok(trial.rows.every((r) => r.settled && r.good === 28 && r.energy > 0 && r.observed[1] === 0));
  assert.ok(trial.rows[0].finish[1]! < trial.rows[1].finish[1]!);
  assert.ok(trial.rows[1].finish[0]! < trial.rows[0].finish[0]!);
});
