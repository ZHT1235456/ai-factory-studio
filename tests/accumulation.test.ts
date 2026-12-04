import test from 'node:test';
import assert from 'node:assert/strict';
import weights from '../experiments/circulation-v4-cpu/weights.json';
import { controlledTick, windowClock } from '../simulation-core/dispatch';
import { Factory, type Part } from '../simulation-core/engine';
import { carrierRadius, carrierSeat, partHalfHeight, partRadius, support } from '../simulation-core/geometry';
import { layoutContext } from '../simulation-core/layoutContext';
import { compileLayout } from '../simulation-core/layout';
import { beltLimit, beltPoint, planarDistance } from '../simulation-core/materialFlow';
import { device, closedLoopDemo, type Device, type Project } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';

test('示范线整单运行与反序停机重启时，机床入口和积放段每帧都给托盘留出 120 mm', () => {
  for (const reverse of [false, true]) {
    const p = closedLoopDemo();
    // Keep the inlet under load long enough to force a carrier to stop at the clearance limit.
    p.autoDispatch = false;
    p.devices.find((d) => d.kind === 'source')!.cycle = 3;
    p.devices.find((d) => d.id === 'CNC-01')!.cycle = 42;
    if (reverse) p.devices.reverse();
    const f = new Factory(p),
      context = layoutContext(p, f.layout),
      clock = windowClock(f, weights);
    let sampleCount = 0,
      minimum = Infinity,
      stoppedAt = 0,
      gated = false;
    for (let t = 0; t < 1800 && !f.settled(); t++) {
      const cnc = f.state.units['CNC-01'],
        belt = f.state.units['CV-01'];
      if (reverse && !stoppedAt && cnc.active && belt.active) {
        f.setStopped('CNC-01', true);
        stoppedAt = t;
      }
      if (stoppedAt && t === stoppedAt + 25) f.setStopped('CNC-01', false);
      const before = f.get_state();
      controlledTick(f, weights, context, clock);
      f.check();
      if (belt.reason?.includes('交接区')) gated = true;
      for (let k = 0; k < 12; k++) {
        const frame = sceneState(p, f.layout, f.state, before, k / 12);
        const trays = [...frame.trays.values()].filter((v) => v.owner === 'CV-01' || v.owner === 'CNC-01');
        for (let i = 0; i < trays.length; i++)
          for (const other of trays.slice(i + 1)) {
            const a = trays[i],
              b = other;
            if (Math.abs(a.point[1] - b.point[1]) > 2 * partHalfHeight + carrierSeat) continue;
            const rimGap = planarDistance(a.point, b.point) - 2 * carrierRadius;
            assert.ok(rimGap >= 0.12 - 1e-6, JSON.stringify({ t, k, a, b, rimGap }));
            if (a.owner !== b.owner) {
              sampleCount++;
              minimum = Math.min(minimum, rimGap);
            }
          }
      }
    }
    assert.equal(f.state.good, 20);
    assert.ok(
      f.settled() && gated && sampleCount > 100 && minimum < 0.121,
      JSON.stringify({ reverse, settled: f.settled(), gated, sampleCount, minimum, stoppedAt }),
    );
    if (reverse) assert.ok(stoppedAt > 0);
  }
});

function dock(a: Device, b: Device, gap = 0) {
  const out = support(a, 1),
    entry = support(b, 0),
    yaw = (a.yaw * Math.PI) / 180;
  b.x += out[0] - entry[0] + gap * Math.cos(yaw);
  b.z += out[2] - entry[2] - gap * Math.sin(yaw);
}

test('恢复旧版已经靠在一起的快照时，后件原地等候，前件移开后按原编号交付', () => {
  const p = closedLoopDemo(),
    f = new Factory(p);
  const context = layoutContext(p, f.layout),
    clock = windowClock(f, weights);
  const mill = f.state.units['CNC-01'],
    belt = f.state.units['CV-01'];
  while (f.state.t < 600 && !(mill.active && mill.remaining === mill.duration && belt.active))
    controlledTick(f, weights, context, clock);
  assert.ok(mill.active && mill.remaining === mill.duration && belt.active);
  const a = mill.active.id,
    b = belt.active.id;
  const legacy = f.get_state();
  legacy.units['CV-01'].active!.belt = 1;
  legacy.units['CV-01'].remaining = 0;
  const restored = new Factory(p, legacy, f.layout);
  restored.setStopped('CNC-01', true);
  const at = () => sceneState(p, f.layout, restored.state).parts;
  const stop = at().get(b)!.point;
  assert.ok(planarDistance(at().get(a)!.point, stop) < 1e-7);
  for (let i = 0; i < 4; i++) {
    restored.tick();
    assert.deepEqual(at().get(b)!.point, stop);
  }
  restored.setStopped('CNC-01', false);
  let separated = false;
  for (let i = 0; i < 2000 && !restored.settled(); i++) {
    restored.tick();
    restored.check();
    const frame = at(),
      front = frame.get(a),
      rear = frame.get(b);
    if (front?.owner === 'CNC-01' && rear?.owner === 'CV-01') {
      assert.deepEqual(rear.point, stop);
      if (planarDistance(rear.point, front.point) > 2 * carrierRadius + 0.12) separated = true;
    }
  }
  assert.ok(separated && restored.settled());
  assert.equal(restored.state.good, 20);
});
test('短缓存段比积放节距短时，入口和出口共同保留净空，停机积料后仍能交清全单', () => {
  const source = device('source', 'IN'),
    a = device('conveyor', 'A'),
    b = device('conveyor', 'B'),
    sink = device('sink', 'OUT');
  const devices = [source, a, b, sink];
  for (const d of devices) {
    d.yaw = 27;
    d.failure = 0;
  }
  a.width = 1.35;
  b.width = 0.27;
  source.cycle = 1;
  a.cycle = b.cycle = 1;
  sink.cycle = 23;
  dock(source, a, 0.035);
  dock(a, b);
  dock(b, sink);
  const p: Project = {
    version: 1,
    name: '短缓存',
    seed: 17,
    order: 9,
    devices,
    links: [
      ['IN', 'A'],
      ['A', 'B'],
      ['B', 'OUT'],
    ],
  };
  const f = new Factory(p);
  assert.deepEqual(f.layout.issues, []);
  let held = false,
    crossed = false;
  for (let t = 0; t < 1000 && !f.settled(); t++) {
    if (t === 24) f.setStopped('OUT', true);
    if (t === 64) f.setStopped('OUT', false);
    const prev = f.get_state();
    f.tick();
    f.check();
    for (let k = 0; k < 12; k++) {
      const frame = sceneState(p, f.layout, f.state, prev, k / 12);
      const parts = [...frame.parts.values()];
      for (let j = 0; j < parts.length; j++)
        for (const v of parts.slice(j + 1)) {
          const u = parts[j];
          if (Math.abs(u.point[1] - v.point[1]) > 2 * partHalfHeight) continue;
          const free = planarDistance(u.point, v.point) - 2 * partRadius;
          assert.ok(free >= 0.12 - 1e-6, JSON.stringify({ t, k, u, v, free }));
          if (new Set([u.owner, v.owner]).has('B')) crossed = true;
        }
    }
    if (f.state.units.A.reason?.includes('交接区')) held = true;
  }
  assert.ok(held && crossed && f.settled());
  assert.equal(f.state.good, 9);
});

test('旋转弯带和斜面按水平外廓计算裸件、带盘件和空盘的停靠位置', () => {
  for (const section of ['转弯', '倾斜'] as const) {
    const d = device('conveyor', 'B', 3, 2);
    d.section = section;
    d.yaw = 39;
    d.width = 2.3;
    d.depth = 1.2;
    if (section === '倾斜') d.height = 2.3;
    const layout = compileLayout({ version: 1, devices: [d], links: [], seed: 1, order: 1, name: '尺寸' });
    const front: Part = { id: -2, tray: 2, born: 0, entered: 0, belt: 0.71 };
    for (const tray of [undefined, 3]) {
      const back: Part = { id: 3, tray, born: 0, entered: 0, entry: support(d, 0) };
      const point = beltPoint(d, front, front.belt!, layout),
        pitch = 0.12 + carrierRadius + (tray ? carrierRadius : partRadius);
      const stop = beltLimit(d, layout, back.entry, front.belt!, point, pitch);
      assert.ok(stop > 0 && stop < front.belt!);
      assert.ok(Math.abs(planarDistance(point, beltPoint(d, back, stop, layout)) - pitch) < 1e-6);
    }
  }
});
