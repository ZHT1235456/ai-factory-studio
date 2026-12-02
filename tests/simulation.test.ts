import test from 'node:test';
import assert from 'node:assert/strict';
import { demo, parseProject, randomProject } from '../simulation-core/project';
import { Factory } from '../simulation-core/engine';
import { trajectory, splitFor } from '../simulation-core/data';
import { planRoute } from '../simulation-core/route';
test('订单、队列容量、守恒及确定性回放', () => {
  for (const seed of [3, 37, 609, 630]) {
    const f = new Factory(randomProject(seed));
    for (let i = 0; i < 30; i++) {
      f.step();
      f.check();
    }
    const b = new Factory(f.p, f.get_state());
    for (let i = 0; i < 80; i++) {
      f.step();
      b.step();
      f.check();
    }
    assert.ok(f.state.good > 0);
    assert.deepEqual(f.state, b.state);
  }
});
test('故障暂停当前工件并恢复，断路导致堵塞', () => {
  const p = demo();
  p.links = [];
  const f = new Factory(p);
  f.tick();
  f.fault('IN-01');
  const a = f.get_state();
  f.tick();
  assert.equal(f.state.units['IN-01'].remaining, a.units['IN-01'].remaining);
  f.repair('IN-01');
  f.step();
  f.check();
  assert.equal(f.state.units['IN-01'].mode, 'blocked');
});
test('场景校验与 AGV 避障', () => {
  const p = demo();
  assert.deepEqual(parseProject(JSON.stringify(p)), p);
  assert.throws(() => parseProject(JSON.stringify({ ...p, links: [['missing', 'X']] })));
  const a = p.devices.find((d) => d.kind === 'agv')!;
  assert.ok(planRoute(p, a).length > 2);
});
test('以整条轨迹划分集合并冻结历史窗口', () => {
  const rows = [...trajectory(609, 9, 12)];
  assert.ok(rows.every((r) => r.split === 'test'));
  assert.equal(splitFor(8), 'validation');
  assert.deepEqual(rows[0].next_observation, rows[1].observation);
  assert.deepEqual(rows[1].history, rows[0].observation);
  assert.ok(rows.at(-1)?.truncated);
});
