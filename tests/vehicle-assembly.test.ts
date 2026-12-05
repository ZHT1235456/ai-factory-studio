import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Factory } from '../simulation-core/engine';
import { parseProject } from '../simulation-core/project';
import { vehicleDemo } from '../simulation-core/vehicleProject';
import { kitNames, mainStages } from '../simulation-core/vehicle';
import { sceneState } from '../simulation-core/sceneState';
import { compareVehicles } from '../simulation-core/vehicleTrial';
import { supportsVehicleModel, vehicleInput, vehiclePredict } from '../simulation-core/vehicleForecast';
import { vehicleWeights as model, vehicleReport as report } from '../simulation-core/vehicleModel';
function until(f: Factory, done: () => boolean, max = 4000) {
  for (let i = 0; i < max && !done(); i++) {
    f.tick();
    f.check();
  }
  assert.ok(done(), '仿真未完成 ' + f.state.t);
}
test('交付的总装工程连接十四道主工序、八条配套支线和离线返修位', () => {
  const p = parseProject(readFileSync('examples/ev-final-assembly.aifactory', 'utf8'));
  assert.deepEqual(p, vehicleDemo());
  const f = new Factory(p);
  assert.equal(f.nodes.length, 32);
  assert.ok(mainStages.every((r) => p.devices.some((d) => d.vehicleRole === r)));
  assert.equal(Object.keys(f.layout.edges).length, 32);
  assert.deepEqual(f.layout.issues, []);
  assert.equal(supportsVehicleModel(f), true);
  p.devices.find((d) => d.id === 'SQ-5')!.x += 0.6;
  const g = new Factory(p);
  assert.equal(supportsVehicleModel(g), false);
  assert.ok(g.layout.issues.some((i) => i.message.includes('接口')));
  until(g, () => g.state.t === 500);
  assert.equal(g.state.good, 0);
  assert.match(g.state.units['GA-060'].reason!, /缺料/);
});
test('缺电池时保留车身与已装序列，恢复后每车八套，整单无余件', () => {
  const f = new Factory(vehicleDemo());
  f.setStopped('KS-5', true);
  until(f, () => f.state.t === 360);
  const u = f.state.units['GA-060'];
  assert.match(u.reason!, /动力电池包/);
  assert.equal(f.state.good, 0);
  const id = u.active!.id,
    serials = { ...u.active!.car!.serials };
  const g = new Factory(f.p, f.get_state());
  g.setStopped('KS-5', false);
  until(g, () => g.settled());
  assert.equal(g.state.good, 24);
  const ledger = g.state.vehicleLine!,
    receipt = ledger.receipts.find((v) => v.id === id)!;
  assert.equal(Object.keys(receipt.serials).length, 8);
  for (const k of kitNames) {
    if (serials[k]) assert.equal(receipt.serials[k], serials[k]);
    assert.equal(ledger.issued[k], 24);
    assert.equal(ledger.fitted[k], 24);
  }
  assert.equal(new Set(ledger.receipts.flatMap((r) => Object.values(r.serials))).size, 192);
  assert.equal(f.state.t, 360);
});
test('关闭车身放行后，已上线车辆完成装配，设备占用秒数守恒', () => {
  const f = new Factory(vehicleDemo());
  until(f, () => f.state.created === 1);
  for (let t = 0; t < 700; t++) f.tick([0.5, 0.5, 0.5], { 'GA-010': 0 });
  f.check();
  assert.equal(f.state.created, 1);
  assert.equal(f.state.good, 1);
  for (const u of Object.values(f.state.units)) assert.ok(u.busy + u.down + u.wait <= f.state.t);
  until(f, () => f.settled());
  assert.equal(f.state.good, 24);
});
test('同一辆车侧向离线返修并复检，隔离后按工单补车', () => {
  const f = new Factory(vehicleDemo());
  f.inspectNext('GA-130', 'rework');
  until(f, () => !!f.state.units['RW-01'].active);
  const part = f.state.units['RW-01'].active!;
  assert.equal(part.id, 1);
  assert.equal(f.state.good, 0);
  until(f, () => f.state.good === 1);
  assert.deepEqual(f.state.vehicleLine!.receipts[0].serials, part.car!.serials);
  assert.equal(f.state.vehicleLine!.receipts[0].repairs, 1);
  f.inspectNext('GA-130', 'scrap');
  until(f, () => f.settled());
  assert.equal(f.state.scrap, 1);
  assert.equal(f.state.created, 25);
  assert.equal(f.state.good, 24);
  assert.ok(f.state.vehicleLine!.receipts.some((r) => r.outcome === '隔离'));
});
test('整车、已装模块和滑橇在回转与交接时连续移动', () => {
  const f = new Factory(vehicleDemo());
  let seenTurn = false,
    seenWheels = false;
  let prev = sceneState(f.p, f.layout, f.state);
  for (let i = 0; i < 630; i++) {
    const old = f.get_state();
    f.tick();
    const now = sceneState(f.p, f.layout, f.state);
    const body = now.parts.get(1),
      prior = prev.parts.get(1);
    if (body && prior) {
      const distance = Math.hypot(...body.point.map((v, j) => v - prior.point[j]));
      assert.ok(distance < 1.85, '滑橇发生跳变 ' + body.owner + ' ' + distance);
      if (body.owner === 'SK-070') seenTurn = true;
      const mid = sceneState(f.p, f.layout, f.state, old, 0.5).parts.get(1)!;
      assert.ok(mid.point.every((v, j) => Math.abs(v - (prior.point[j] + body.point[j]) / 2) < 1e-8));
      const car = f.state.units[body.owner].active?.car;
      if (car?.serials.wheels) {
        seenWheels = true;
        const rim = now.parts.get(car.serials.wheels)!;
        assert.deepEqual(rim.point, body.point);
      }
    }
    prev = now;
  }
  assert.ok(seenTurn && seenWheels);
});
test('打包的 JEPA 在留出样本与 PyTorch 一致，比较节拍不修改原工单', () => {
  assert.equal(report.latent, 256);
  assert.equal(model.encoder.b.length, report.latent);
  assert.deepEqual(report.split_episodes, [1600, 200, 200]);
  const sample = report.parity,
    pred = vehiclePredict(model, sample);
  let sum = 0;
  sample.caps.forEach((cap, i) => {
    const bin = Math.max(0, Math.min(sample.raw[i], cap - sum));
    sum += bin;
    assert.ok(Math.abs(bin - pred.bins[i]) < 0.00002);
  });
  assert.ok(Math.abs(pred.wip - Math.max(0, Math.min(sample.pending, sample.raw[5]))) < 0.00002);
  assert.ok(Math.abs(pred.wait - Math.max(0, Math.min(pred.wip, sample.raw[4]))) < 0.00002);
  const f = new Factory(vehicleDemo());
  until(f, () => f.state.good === 2);
  const snapshot = f.get_state();
  const result = compareVehicles(f, model);
  assert.equal(result.rows.length, 3);
  assert.deepEqual(f.get_state(), snapshot);
  const clone = new Factory(f.p, snapshot);
  for (let i = 0; i < 48; i++) clone.tick();
  assert.equal(result.rows[0].good, clone.state.good - f.state.good);
  until(f, () => f.settled());
  assert.deepEqual(vehiclePredict(model, vehicleInput(f)), { bins: [0, 0, 0, 0], wip: 0, wait: 0 });
});
