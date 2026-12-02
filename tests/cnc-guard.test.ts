import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Mesh, Raycaster, Vector3, type Object3D } from 'three';
import { buildAsset } from '../frontend/src/procedural';
import { bindMotion } from '../frontend/src/procedural/motion';
import { glass } from '../frontend/src/procedural/primitives';
import { acceptanceLine } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import {
  carrierRadius,
  carrierSeat,
  cncCycle,
  cncGuardObstruction,
  distance,
  partHalfHeight,
  scales,
  stationPoint,
} from '../simulation-core/geometry';
import { device, type Device } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';

function machineAsset(d: Device) {
  // Only the lettering on the nameplates uses canvas. All geometry and transforms are the desktop assets.
  if (typeof document !== 'undefined') return buildAsset(d);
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

const bounds = (o: Object3D) => new Box3().setFromObject(o);
test('两种 CNC 的真实门扇在全行程内受导轨支承，避开面板、工件和工作台', () => {
  for (const tended of [false, true]) {
    const d = device('cnc', 'CNC', 0, 0);
    d.robotTended = tended;
    if (tended) {
      d.width *= 0.82;
      d.height *= 1.14;
      d.depth *= 0.91;
    }
    const [sx, sy, sz] = scales(d),
      model = machineAsset(d),
      draw = bindMotion(model, d);
    model.updateMatrixWorld(true);
    const table = model.getObjectByName('table')!,
      spindle = model.getObjectByName('spindle')!,
      rotor = model.getObjectByName('spindleRotor')!;
    const doors = [-1, 1].map((side) => model.getObjectByName('guardLeaf' + side)!);
    const pockets = [-1, 1].map((side) => bounds(model.getObjectByName('guardFascia' + side)!));
    const rail = bounds(model.getObjectByName('guardTrack')!),
      sill = bounds(model.getObjectByName('guardSill')!);
    let last = -Infinity,
      sawClosing = false,
      sawCut = false,
      sawOpening = false;
    for (let i = 0; i <= 500; i++) {
      const t = i / 500,
        cycle = cncCycle(t);
      draw({
        progress: t,
        position: [0, 0],
        joints: [],
        aperture: 1,
        phase: '',
        hasCarrier: true,
        fixtureClosed: 1,
      });
      model.updateMatrixWorld(true);
      const bed = bounds(table),
        [left, right] = doors.map(bounds);
      const gap = right.min.x - left.max.x;
      assert.ok(gap > -1e-6);
      assert.ok(left.min.x >= pockets[0].min.x && right.max.x <= pockets[1].max.x);
      assert.ok(left.max.z < pockets[0].min.z && right.max.z < pockets[1].min.z);
      assert.ok(!bed.intersectsBox(sill) && !bed.intersectsBox(left) && !bed.intersectsBox(right));
      const [x, y, z] = stationPoint(d, t);
      const load = new Box3(
        new Vector3(x - carrierRadius, y - partHalfHeight, z - carrierRadius),
        new Vector3(x + carrierRadius, y + partHalfHeight + carrierSeat, z + carrierRadius),
      );
      assert.ok(!load.intersectsBox(left) && !load.intersectsBox(right));
      for (const leaf of doors) {
        const roller = bounds(leaf.getObjectByName('guardRoller1')!);
        assert.ok(Math.abs(roller.min.y - rail.max.y) < 1e-5);
        assert.ok(roller.min.x >= rail.min.x && roller.max.x <= rail.max.x);
      }
      if (cycle.doorClosed === 0) {
        assert.ok(left.max.x <= pockets[0].max.x && right.min.x >= pockets[1].min.x);
        assert.ok(gap > bed.max.x - bed.min.x + 0.24 * sx);
      } else {
        assert.equal(cycle.shuttle, 0);
        assert.ok(bed.max.z < left.min.z);
      }
      if (i && cycle.doorClosed > last) sawClosing = true;
      if (i && cycle.doorClosed < last) sawOpening = true;
      if (cycle.cut > 0 && cycle.cut < 1) {
        sawCut = true;
        assert.ok(Math.abs(gap) < 1e-6);
        assert.ok(spindle.position.y < 1.87);
      } else {
        assert.equal(spindle.position.y, 1.87);
        assert.ok(Math.abs(Math.sin(rotor.rotation.y / 2)) < 1e-6);
      }
      if (i) assert.ok(Math.abs(cycle.doorClosed - last) < 0.05);
      last = cycle.doorClosed;
      if (tended) {
        const datum = table.localToWorld(new Vector3(0, 0.215, 0));
        assert.ok(distance(stationPoint(d, t), [datum.x, datum.y + partHalfHeight, datum.z]) < 1e-6);
      }
      if (i === 280) {
        const ray = new Raycaster(new Vector3(0.375 * sx, 1.49 * sy, 3 * sz), new Vector3(0, 0, -1));
        const hits = ray.intersectObject(doors[1]);
        assert.ok(hits.length > 0 && hits.every(({ object }) => (object as Mesh).material === glass));
      }
    }
    assert.ok(sawClosing && sawCut && sawOpening);
  }
});

test('关门中途停机可冻结半开位置，从快照恢复后才合门、切削和重新开门', () => {
  const f = acceptanceLine(),
    id = 'CNC-02';
  const pose = (sim: Factory) => cncCycle(sceneState(sim.p, sim.layout, sim.state).stations[id].progress);
  for (let i = 0; i < 120 && !(pose(f).doorClosed > 0.05 && pose(f).doorClosed < 0.95); i++) f.tick();
  const held = pose(f);
  assert.ok(held.doorClosed > 0.05 && held.doorClosed < 0.95);
  assert.equal(held.cut, 0);
  f.setStopped(id, true);
  for (let i = 0; i < 8; i++) {
    f.tick();
    assert.deepEqual(pose(f), held);
  }
  const restored = new Factory(f.p, f.get_state(), f.layout);
  f.setStopped(id, false);
  restored.setStopped(id, false);
  let cutting = false,
    opened = false;
  for (let i = 0; i < 24 && !opened; i++) {
    const before = f.get_state();
    f.tick();
    restored.tick();
    assert.deepEqual(pose(f), pose(restored));
    for (let k = 1; k <= 12; k++) {
      const v = cncCycle(sceneState(f.p, f.layout, f.state, before, k / 12).stations[id].progress);
      if (v.cut > 0 && v.cut < 1) {
        assert.equal(v.doorClosed, 1);
        cutting = true;
      }
      if (cutting && v.doorClosed === 0) {
        assert.equal(v.cut, 1);
        opened = true;
        break;
      }
    }
  }
  assert.ok(cutting && opened);
});

test('自建机床按实际工件和托盘校验门口尺寸，超宽托盘停在外侧工装', () => {
  const p = acceptanceLine().p,
    mill = p.devices.find((d) => d.id === 'CNC-02')!;
  mill.width = 0.5;
  assert.equal(cncGuardObstruction(mill, true, false), undefined);
  assert.match(cncGuardObstruction(mill, true, true)!, /过窄/);
  assert.match(cncGuardObstruction({ ...mill, width: 3.2, height: 0.18 }, true, false)!, /净高/);
  assert.match(cncGuardObstruction({ ...mill, width: 3.2, depth: 0.16 }, true, false)!, /深度/);
  const f = new Factory(p);
  assert.deepEqual(f.layout.issues, []);
  for (let i = 0; i < 180; i++) {
    f.tick();
    f.check();
  }
  const u = f.state.units[mill.id],
    scene = sceneState(p, f.layout, f.state);
  assert.match(u.reason!, /过窄/);
  assert.equal(u.active?.id, 1);
  assert.equal(u.active?.finishMachined, undefined);
  assert.equal(f.state.good, 0);
  assert.deepEqual(cncCycle(scene.stations[mill.id].progress), { shuttle: 1, doorClosed: 0, cut: 0 });
});
