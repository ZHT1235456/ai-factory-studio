import { sortingDemo } from '../simulation-core/project';
import test from 'node:test';
import assert from 'node:assert/strict';
import weights from '../experiments/circulation-v4-cpu/weights.json';
import {
  acceptanceLine,
  controlledTick,
  dispatchForecast,
  enableDispatch,
  forecastLimits,
  observation,
  windowClock,
} from '../simulation-core/dispatch';
import { defaultAction, Factory } from '../simulation-core/engine';
import { layoutContext } from '../simulation-core/layoutContext';
import { device, type Project } from '../simulation-core/project';
import { stationRate } from '../simulation-core/stationRates';

test('两段辊道可在同一秒分别调速，跨窗只改变位移增量', () => {
  const a = device('conveyor', '进料甲'),
    b = device('conveyor', '出料乙', 10, 0);
  const p: Project = { version: 1, devices: [a, b], links: [], order: 2, seed: 9, name: '双辊道' };
  const f = new Factory(p);
  f.state.created = 2;
  for (const [i, d] of p.devices.entries()) {
    Object.assign(f.state.units[d.id], {
      active: { id: i + 1, born: 0, entered: 0, belt: 0.2 },
      mode: 'busy',
      duration: 20,
      remaining: 16,
    });
  }
  f.tick(defaultAction, { 进料甲: 0.6, 出料乙: 1.25 });
  const left = f.state.units[a.id].active!,
    right = f.state.units[b.id].active!;
  assert.ok(Math.abs(left.belt! - 0.23) < 1e-9 && Math.abs(right.belt! - 0.2625) < 1e-9);
  f.tick(defaultAction, { 进料甲: 1.25 });
  assert.ok(Math.abs(left.belt! - 0.2925) < 1e-9 && Math.abs(right.belt! - 0.3125) < 1e-9);
  f.state.units[a.id].duration = 2;
  const at = left.belt!;
  f.tick(defaultAction, { 进料甲: 200 });
  assert.ok((left.belt! - at) * f.layout.beltDistances[a.id].at(-1)! <= 2 + 1e-9);
  assert.equal(stationRate(a, { 进料甲: NaN }), 1);
  f.check();
});

test('暂缓新料时，已领料的工件仍能交付，空盘回仓，低速移载台逐件交接', () => {
  const f = acceptanceLine(sortingDemo()),
    s = f.state;
  for (let t = 0; t < 20; t++) f.tick(defaultAction, { 'IN-01': 0 });
  assert.equal(s.created, 0);
  assert.equal(s.trayPools!['IN-01'].length, 6);
  f.tick();
  assert.equal(s.created, 1);
  let fractional = false;
  for (let t = 0; t < 400 && !(s.good && s.trayPools!['IN-01'].length === 6); t++) {
    f.tick(defaultAction, { 'IN-01': 0, 'TR-01': 0.65, 'AGV-RT': 1.25 });
    if (!Number.isInteger(s.units['TR-01'].remaining)) fractional=true;
    f.check();
  }
  assert.ok(fractional);
  assert.deepEqual(
    [s.created, s.good, s.units['TR-01'].completed, s.units['TR-02'].completed, s.trayPools!['IN-01'].length],
    [1, 1, 1, 1, 6],
  );
  f.tick();
  assert.equal(s.created, 2);
});

test('控制窗的逐台决策可还原，首窗预测与侧栏一致，试算不读取真实未来噪声', () => {
  const f = acceptanceLine(),
    c = windowClock(f, weights),
    ctx = layoutContext(f.p, f.layout);
  let diverged = false;
  for (let t = 0; t < 192 && !diverged; t++) {
    const start = f.get_state(),
      history = [...c.previous];
    controlledTick(f, weights, ctx, c);
    const decision = f.state.dispatch?.current;
    if (!decision || start.t !== decision.t || !decision.rates) continue;
    if (
      stationRate(f.p.devices.find((d) => d.id === 'CV-01')!, decision.rates) ===
      stationRate(f.p.devices.find((d) => d.id === 'CV-02')!, decision.rates)
    )
      continue;
    diverged = true;
    const fork = new Factory(f.p, start, f.layout),
      limits = forecastLimits(fork, 4);
    const pred = dispatchForecast(
      fork,
      weights,
      history,
      observation(fork, weights),
      Array(4).fill(decision.action),
      ctx,
      limits,
      decision,
    );
    assert.ok(Math.abs(decision.estimate - pred[0][8]) < 1e-8);
    assert.deepEqual(fork.state, start);
    fork.state.rng = 123456;
    fork.inspectNext('QC-01', 'scrap');
    controlledTick(fork, weights, ctx, { previous: history, anchor: [0, 0, 0] });
    assert.deepEqual(fork.state.dispatch!.current, decision);
    enableDispatch(fork, false);
    assert.equal(fork.state.dispatch!.current, undefined);
  }
  assert.ok(diverged, '在实际工单中为两个辊道选出了不同倍率');
});

test('自定义设备编号按现场连接分别受控，停机恢复后仍能交清工单', () => {
  const p = acceptanceLine().p;
  const rename = (id: string) => 'LINE-B-' + id;
  for (const d of p.devices) d.id = rename(d.id);
  p.links = p.links.map(([a, b]) => [rename(a), rename(b)]);
  for (const circuit of p.circuits!) {
    circuit.stops = circuit.stops.map(rename);
    if (circuit.kind === 'rework') circuit.station = rename(circuit.station);
  }
  p.order = p.orders![0].quantity = 5;
  const f = new Factory(p),
    clock = windowClock(f, weights),
    ctx = layoutContext(p, f.layout);
  let metered = false;
  for (let i = 0; i < 600 && !f.settled(); i++) {
    if (i === 48 || i === 93) f.setStopped(rename('CNC-02'), i === 48);
    controlledTick(f, weights, ctx, clock);
    f.check();
    const rates = f.state.dispatch?.current?.rates ?? {};
    assert.ok(Object.keys(rates).every((id) => id in f.state.units));
    metered ||= rates[rename('IN-01')] === 0 && rates[rename('CV-01')] < rates[rename('CV-02')];
  }
  assert.ok(metered && f.settled());
  assert.equal(f.state.good, 5);
});
