import assert from 'node:assert/strict';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { buildAsset } from '../frontend/src/procedural';
import { bindMotion } from '../frontend/src/procedural/motion';
import { Factory } from '../simulation-core/engine';
import { acceptanceLine } from '../simulation-core/dispatch';
import {
  assemblyDeck,
  assemblyLane,
  assemblyObstruction,
  assemblyPress,
  carrierSeat,
  cncCycle,
  distance,
  local,
  partHalfHeight,
  scales,
  stationPoint,
  support,
} from '../simulation-core/geometry';
import { compileLayout } from '../simulation-core/layout';
import { demo, device, machineTendingDemo, type Device } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';

function asset(d: Device) {
  const ctx = { fillRect() {}, fillText() {} };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => ctx }) },
  });
  try {
    return buildAsset(d);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
  }
}

test('窄输送段允许裸件通过，宽托盘停在上游，弯带同时校验两端净宽', () => {
  for (const withTray of [true, false]) {
    const p = machineTendingDemo();
    if (!withTray) {
      delete p.devices[0].palletCount;
      delete p.circuits;
      p.devices = p.devices.filter((d) => d.id !== 'AGV-RT');
    }
    p.devices.find((d) => d.id === 'CV-01')!.depth = 0.25;
    for (const d of p.devices) {
      d.failure = 0;
      d.quality = 1;
    }
    const f = new Factory(p);
    assert.deepEqual(f.layout.issues, []);
    for (let i = 0; i < 250; i++) {
      f.tick();
      f.check();
    }
    if (withTray) {
      assert.equal(f.state.created, 1);
      assert.equal(f.state.units['IN-01'].active?.tray, 6);
      assert.match(f.state.units['IN-01'].reason!, /CV-01.*托盘/);
      assert.equal(f.state.good, 0);
    } else assert.ok(f.state.good > 0);
  }
  const bend = device('conveyor', 'B');
  bend.width = 0.6;
  bend.section = '转弯';
  assert.ok(
    compileLayout({ ...demo(), devices: [bend], links: [] }).issues.some((i) => /输送面/.test(i.message)),
  );
});

function align(upstream: Device, downstream: Device) {
  const out = support(upstream, 1),
    input = support(downstream, 0);
  downstream.x += out[0] - input[0];
  downstream.z += out[2] - input[2];
}

test('非等比例旋转弯带能实际对接，匀速过弯、堵塞积料和末帧交接保持在辊道上', () => {
  const source = device('source', 'in'),
    bend = device('conveyor', 'bend'),
    sink = device('sink', 'out');
  bend.width = 16;
  bend.capacity = 6;
  bend.section = '转弯';
  bend.yaw = source.yaw = 27;
  sink.yaw = bend.yaw - 90;
  source.cycle = 1;
  sink.cycle = 1;
  align(source, bend);
  align(bend, sink);
  const p = {
    ...demo(),
    order: 12,
    devices: [source, bend, sink],
    links: [
      ['in', 'bend'],
      ['bend', 'out'],
    ] as [string, string][],
  };
  for (const d of p.devices) d.failure = 0;
  const f = new Factory(p);
  assert.deepEqual(f.layout.issues, []);
  const speeds: number[] = [];
  let full = false,
    movingTransfer = false;
  for (let i = 0; i < 180 && !f.settled(); i++) {
    if (i === 22) f.setStopped(sink.id, true);
    if (i === 85) f.setStopped(sink.id, false);
    const before = f.get_state();
    f.tick();
    f.check();
    const old = before.units.bend,
      next = f.state.units.bend;
    if (!old.active) continue;
    const visible = (alpha: number) => sceneState(p, f.layout, f.state, before, alpha).parts;
    let prev = visible(0);
    for (let k = 1; k <= 12; k++) {
      const now = visible(k / 12);
      for (const part of prev.values()) {
        const end = now.get(part.id);
        if (part.owner !== bend.id || !end) continue;
        const [x, , z] = local(bend, end.point);
        assert.ok(Math.abs(Math.hypot(x + 1.8, 1 - z) - 2) < 1e-6, '工件切过弯带内侧');
        if (part.id === 1 && old.active.belt !== next.active?.belt && next.active?.id === 1)
          speeds.push(distance(part.point, end.point) * 12);
      }
      prev = now;
    }
    if (old.active.id !== next.active?.id && (old.active.belt ?? 0) < 0.999) movingTransfer = true;
    if (i === 84) {
      const queued = [...visible(1).values()].filter((v) => v.owner === bend.id);
      full = queued.length === bend.capacity;
      for (let j = 1; j < queued.length; j++)
        assert.ok(distance(queued[j - 1].point, queued[j].point) >= 0.31999);
    }
  }
  assert.ok(full, '设备停机时应积满 6 件');
  assert.ok(movingTransfer, '至少一件在弯道末段运动中交接');
  assert.ok(f.settled());
  assert.ok(speeds.length > 24 && Math.max(...speeds) / Math.min(...speeds) < 1.025);
  assert.equal(f.state.good, 12);
});

test('装配工作台通道有实物承托，压头只在工件停稳后接触实际顶面，退回后才出料', () => {
  const d = device('assembly', 'AT');
  d.width *= 1.2;
  d.height *= 0.94;
  const model = asset(d),
    animate = bindMotion(model, d),
    ram = model.getObjectByName('assemblyRam')!;
  const [sx, sy] = scales(d);
  model.updateMatrixWorld(true);
  for (let i = 0; i <= 32; i++)
    for (const dz of [-0.1, 0, 0.1]) {
      const ray = new Raycaster(
        new Vector3((-0.89 + (1.78 * i) / 32) * sx, assemblyDeck * sy + 0.14, assemblyLane + dz),
        new Vector3(0, -1, 0),
      );
      assert.ok(Math.abs(ray.intersectObject(model)[0].point.y - assemblyDeck * sy) < 1e-5);
    }
  for (const hasCarrier of [false, true]) {
    let touches = 0;
    for (let i = 0; i <= 250; i++) {
      const progress = i / 250,
        point = stationPoint(d, progress);
      animate({ progress, hasCarrier, position: [0, 0], joints: [], aperture: 1, phase: '' });
      const face = point[1] + partHalfHeight + (hasCarrier ? carrierSeat : 0);
      assert.ok(ram.position.y * sy >= face - 1e-8);
      if (assemblyPress(progress) > 0) assert.ok(Math.abs(point[0]) < 1e-8);
      if (Math.abs(ram.position.y * sy - face) < 1e-8) touches++;
    }
    assert.ok(touches > 5);
  }
  assert.match(assemblyObstruction({ ...d, height: 0.18 }, true, true)!, /净高/);
});

test('返修返回指定机床时沿途的加工中心只转运，刀具保持抬起', () => {
  const f = acceptanceLine();
  f.inspectNext('QC-01', 'rework');
  const rough = f.p.devices.find((d) => d.id === 'CNC-01')!;
  const model = asset(rough),
    animate = bindMotion(model, rough);
  let sawBypass = false;
  for (let i = 0; i < 1200 && !sawBypass; i++) {
    const prev = f.get_state();
    f.tick();
    if (f.state.units[rough.id].active?.reworkStation !== 'CNC-02') continue;
    for (let k = 0; k <= 8; k++) {
      const pose = sceneState(f.p, f.layout, f.state, prev, k / 8).stations[rough.id];
      const cut = cncCycle(pose.progress).cut;
      if (cut <= 0 || cut >= 1) continue;
      animate(pose);
      assert.equal(pose.processPayload, false);
      assert.equal(model.getObjectByName('spindle')!.position.y, 1.87);
      assert.equal(model.getObjectByName('spindleRotor')!.rotation.y, 0);
      sawBypass = true;
    }
  }
  assert.ok(sawBypass);
});
