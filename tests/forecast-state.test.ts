import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Factory, WINDOW, type Snapshot } from '../simulation-core/engine';
import { acceptanceLine, forecastLimits } from '../simulation-core/dispatch';
import { familyProject } from '../simulation-core/layoutFamilies';
import { layoutContext } from '../simulation-core/layoutContext';
import { rollout, type Weights } from '../simulation-core/model';
import { scheduledOrders } from '../simulation-core/project';
import { vehicleDemo } from '../simulation-core/vehicleProject';
import { vehicleInput, vehiclePolicy, vehiclePredict } from '../simulation-core/vehicleForecast';
import { vehicleModelId, vehicleWeights } from '../simulation-core/vehicleModel';
import { compareVehicles } from '../simulation-core/vehicleTrial';
import { remoteForecast, type RemoteForecastInput } from '../frontend/src/worldmodel/remoteForecast';

const weights = (name: string): Weights =>
  JSON.parse(readFileSync('experiments/' + name + '/weights.json', 'utf8'));
const base = weights('topology-v3-cpu');
const loop = weights('circulation-v4-cpu');

function belt() {
  const p = familyProject('belt', 42);
  p.autoDispatch = false;
  for (const d of p.devices) d.failure = 0;
  return p;
}

test('普通线按工单释放时刻限制分窗产出，完工后不再预测出库或新增耗电', () => {
  const p = belt();
  p.order = 1;
  p.orders = [{ id: 'LATER', quantity: 1, release: 30, due: 150, priority: 1 }];
  const f = new Factory(p);
  const ctx = layoutContext(p, f.layout);
  const forecast = () =>
    rollout(base, f.observe(), f.observe(), Array(4).fill(f.state.action), ctx, forecastLimits(f, 4));
  assert.deepEqual(
    forecastLimits(f, 4).map((v) => v.deliverable),
    [0, 0, 1, 1],
  );
  const pred = forecast();
  assert.deepEqual(
    pred.slice(0, 2).map((row) => [row[0], row[8]]),
    [
      [0, 0],
      [0, 0],
    ],
  );
  assert.ok(pred.slice(0, 2).every((row) => row.slice(1, 8).every((v) => v === 0)));
  assert.ok(pred.reduce((total, row) => total + row[8], 0) <= 1);
  while (!f.settled() && f.state.t < 200) f.step();
  assert.equal(f.state.good, 1);
  const frozen = f.observe();
  frozen.fill(0, 8, 11);
  assert.deepEqual(forecast(), Array(4).fill(frozen));
});

test('服务端支持工单约束时一次推演，旧版按修正后的状态逐步推演，结果一致且可取消', async () => {
  const f = acceptanceLine();
  f.reviseOrders([{ ...scheduledOrders(f.p)[0], release: 28 }]);
  const input: RemoteForecastInput = {
    run: 'circulation-v4-cpu',
    history: f.loopObservation(),
    observation: f.loopObservation(),
    actions: Array(4).fill(f.state.action),
    layout_context: layoutContext(f.p, f.layout),
    limits: forecastLimits(f, 4),
  };
  const calls: RemoteForecastInput[] = [];
  const mock = (current: boolean) => async (r: RemoteForecastInput) => {
    calls.push(r);
    return {
      model: r.run,
      latency_ms: 1,
      applied_limits: current,
      pred: rollout(
        loop,
        r.history,
        r.observation,
        r.actions,
        r.layout_context,
        current ? r.limits : undefined,
      ),
    };
  };
  const controller = new AbortController();
  const modern = await remoteForecast(input, mock(true), controller.signal);
  assert.equal(calls.length, 1);
  calls.length = 0;
  const legacy = await remoteForecast(input, mock(false), controller.signal);
  assert.deepEqual(legacy.pred, modern.pred);
  assert.ok(calls.length > 1);
  assert.deepEqual(calls[1].observation, legacy.pred[0]);
  assert.ok(legacy.pred.slice(0, 2).every((row) => row[10] === 0));
  for (const row of legacy.pred) {
    assert.ok(row[22] + row[23] <= 6 + 1e-9);
    assert.ok(6 - row[22] - row[23] <= row[0] + 1e-9);
    assert.ok(row.slice(1, 8).reduce((n, count) => n + count, 0) <= row[0] + row[23] + 1e-9);
  }
  let sent = 0;
  await assert.rejects(
    remoteForecast(
      input,
      async (r) => {
        sent++;
        controller.abort();
        return mock(false)(r);
      },
      controller.signal,
    ),
    { name: 'AbortError' },
  );
  assert.equal(sent, 1);
});

test('停机与断开的工位阻断上游，调晚投料的工单仍允许交付在制件', () => {
  const p = belt();
  p.orders = scheduledOrders(p);
  const f = new Factory(p),
    beltId = p.devices.find((d) => d.kind === 'conveyor')!.id;
  const source = p.devices.find((d) => d.kind === 'source')!,
    sink = p.devices.find((d) => d.kind === 'sink')!;
  for (let i = 0; i < 50 && !(f.state.units[beltId].active || f.state.units[beltId].queue.length); i++)
    f.tick();
  assert.equal(f.state.created, 1);
  f.setStopped(source.id, true);
  f.reviseOrders([{ ...p.orders[0], release: 500 }]);
  assert.deepEqual(forecastLimits(f, 1), [{ available: 1, deliverable: 1 }]);
  f.setStopped(beltId, true);
  assert.deepEqual(forecastLimits(f, 1), [{ available: 1, deliverable: 0 }]);
  f.setStopped(beltId, false);
  for (let i = 0; i < WINDOW * 2; i++) f.tick();
  assert.equal(f.state.good, 1);
  assert.deepEqual(forecastLimits(f, 1), [{ available: 0, deliverable: 0 }]);
  sink.x += 3;
  const severed = new Factory(p);
  assert.ok(severed.layout.issues.length);
  assert.deepEqual(forecastLimits(severed, 1), [{ available: p.order, deliverable: 0 }]);
});

test('新投工件只走正向工艺，返修件可沿已分配的回路返回质检并出库', () => {
  const p = acceptanceLine().p;
  p.order = 1;
  p.orders = [{ ...scheduledOrders(p)[0], quantity: 1 }];
  const broken = structuredClone(p);
  broken.links = broken.links.filter(([a, b]) => a !== 'CV-01' || b !== 'CNC-01');
  const f = new Factory(broken);
  assert.ok(f.layout.edges[JSON.stringify(['CV-01', 'CNC-01'])]);
  assert.ok(forecastLimits(f, 4).every((v) => v.deliverable === 0));
  for (let i = 0; i < 180; i++) f.tick();
  assert.equal(f.state.good, 0);

  const repairing = new Factory(p);
  repairing.inspectNext('QC-01', 'rework');
  const cart = repairing.state.units['AGV-RT'];
  for (let i = 0; !cart.active?.reworkStation && i < 350; i++) repairing.tick();
  assert.equal(cart.active?.reworkStation, 'CNC-02');
  repairing.reviseOrders([{ ...p.orders[0], release: 900 }]);
  assert.equal(forecastLimits(repairing, 1)[0].deliverable, 1);
  repairing.setStopped('CNC-02', true);
  assert.equal(forecastLimits(repairing, 1)[0].deliverable, 0);
  repairing.setStopped('CNC-02', false);
  for (let i = 0; !repairing.settled() && i < 500; i++) repairing.tick();
  assert.equal(repairing.state.good, 1);
});

test('同一快照的实时、策略与服务器使用同一对滚动窗口，回放和切换检查点保留窗口历史', async (t) => {
  const messages = new Map<string, any>();
  const scope = { onmessage: (_e: { data: unknown }) => {} };
  const originalSelf = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const originalPost = Object.getOwnPropertyDescriptor(globalThis, 'postMessage');
  Object.defineProperty(globalThis, 'self', { configurable: true, value: scope });
  Object.defineProperty(globalThis, 'postMessage', {
    configurable: true,
    value: (m: any) => messages.set(m.type, m),
  });
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.after(() => {
    if (originalSelf) Object.defineProperty(globalThis, 'self', originalSelf);
    else Reflect.deleteProperty(globalThis, 'self');
    if (originalPost) Object.defineProperty(globalThis, 'postMessage', originalPost);
    else Reflect.deleteProperty(globalThis, 'postMessage');
  });
  await import('../frontend/src/simulation/worker');
  const send = (type: string, props = {}) => {
    scope.onmessage({ data: { type, revision: 1, ...props } });
    assert.equal(messages.get('error'), undefined);
    return messages.get('state');
  };
  const p = belt();
  send('load', { project: p });
  const totals = [messages.get('state').state] as Snapshot[];
  totals.push(send('reviseOrders', { orders: scheduledOrders(p), intent: 'step' }).state);
  while (totals.length <= 29) totals.push(send('step').state);
  const state = messages.get('state');
  const delta = (end: number) => {
    const a = totals[Math.max(0, end - WINDOW)],
      b = totals[end];
    return [b.good - a.good, b.energy - a.energy, b.scrap - a.scrap];
  };
  assert.deepEqual(state.observations.slice(8, 11), delta(29));
  assert.deepEqual(state.previous.slice(8, 11), delta(17));
  send('future', { action: [0.2, 0.7, 0.5], horizon: 4, plan: true, remoteRequest: 93, forecastEpoch: 7 });
  const future = messages.get('future'),
    remote = future.remote;
  assert.equal(future.forecastEpoch, 7);
  assert.equal(remote.request, 93);
  assert.deepEqual(future.branches[0].pred, state.outlook);
  assert.deepEqual(remote.history, state.previous);
  assert.deepEqual(remote.observation, state.observations);
  assert.deepEqual(remote.actions, future.branches[2].actions);
  assert.deepEqual(
    rollout(base, remote.history, remote.observation, remote.actions, remote.layout_context, remote.limits),
    future.branches[2].pred,
  );

  const switched = send('weights', { weights: loop, name: 'circulation-v4-cpu' });
  assert.equal(switched.previous.length, 26);
  assert.deepEqual(switched.previous.slice(0, 22), state.previous);
  assert.deepEqual(switched.observations.slice(0, 22), state.observations);
  const saved = new Map<number, number[][]>();
  while (totals.length <= 525) {
    const next = send('step');
    totals.push(next.state);
    if (next.state.t < 60) saved.set(next.state.t, next.outlook);
  }
  assert.equal(totals[36].lastGood, delta(36)[0]);
  assert.equal(totals[36].lastEnergy, delta(36)[1]);
  const oldest = messages.get('state').times[0];
  assert.ok(oldest > 29 && saved.has(oldest));
  const replay = send('seek', { value: oldest });
  assert.deepEqual(replay.previous.slice(8, 11), delta(oldest - WINDOW));
  assert.deepEqual(replay.observations.slice(8, 11), delta(oldest));
  assert.deepEqual(replay.outlook, saved.get(oldest));

  await t.test('切到整车工程后，实时预测、三种节拍和实际控制共用内置检查点', () => {
    const project = vehicleDemo();
    const ev = (type: string, props = {}) => send(type, { revision: 2, ...props });
    ev('load', { project });
    ev('reviseOrders', { orders: scheduledOrders(project), intent: 'step' });
    let msg = ev('firstVehicle');
    while (msg.state.t < 420) msg = ev('step');
    assert.equal(msg.state.t, 420);
    assert.equal(msg.modelName, vehicleModelId);
    const f = new Factory(project, msg.state);
    const policy = vehiclePolicy(f, vehicleWeights);
    const forecast = vehiclePredict(vehicleWeights, vehicleInput(f, policy.action, policy.rates));
    assert.deepEqual(msg.carOutlook, forecast);
    assert.deepEqual(msg.outlook.map((row: number[]) => row[8]), forecast.bins);
    ev('compareVehicles');
    const comparison = messages.get('vehicleComparison').result;
    assert.deepEqual(comparison.rows[0].prediction, msg.carOutlook);
    assert.deepEqual(comparison, compareVehicles(f, vehicleWeights, policy));
    const committed = ev('step').state.dispatch.current;
    assert.deepEqual(committed.action, policy.action);
    assert.deepEqual(committed.rates, policy.rates);
    assert.equal(committed.estimate, policy.estimate);
  });
});
