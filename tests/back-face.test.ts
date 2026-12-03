import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Mesh, Vector3 } from 'three';
import { deviceAsset } from './deviceAsset';
import { bindMotion, workpieceLayer } from '../frontend/src/procedural/motion';
import { acceptanceLine } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import { cellPose, keyOfPlan, selectedPlan, tip } from '../simulation-core/armMotion';
import {
  backFaceCell,
  carrierSeat,
  cncCycle,
  distance,
  partHalfHeight,
  raised,
  ringGripHeight,
  type XYZ,
} from '../simulation-core/geometry';
import { sceneState } from '../simulation-core/sceneState';
import { machineTendingDemo, parseProject } from '../simulation-core/project';
import { compileLayout } from '../simulation-core/layout';

const arm = 'RB-01',
  mill = 'CNC-02';
test('旋转和缩放机床后，真实翻面座与环件仍共轴，倒角刀对中并切到背面孔口', () => {
  const d = machineTendingDemo().devices.find((x) => x.id === mill)!;
  d.yaw = 67;
  d.width *= 1.08;
  d.depth *= 0.96;
  const g = deviceAsset(d),
    root = new Group(),
    draw = bindMotion(g, d),
    layer = workpieceLayer();
  root.position.set(d.x, 0, d.z);
  root.rotation.y = (d.yaw * Math.PI) / 180;
  root.add(g);
  const pose = {
    position: [d.x, d.z] as [number, number],
    joints: d.joints,
    aperture: 1,
    phase: '',
    progress: 0,
  };
  const { pivot } = backFaceCell(d),
    rotor = g.getObjectByName('turnRotor')!,
    yaw = (d.yaw * Math.PI) / 180;
  let mesh: Mesh | undefined;
  for (const angle of [0, 0.5 * Math.PI, Math.PI]) {
    draw({ ...pose, turnClamp: 1, turnAngle: angle });
    layer.update(
      new Map([[1, { id: 1, owner: mill, point: pivot, angle, axisYaw: yaw, frontMachined: true }]]),
    );
    const ring = layer.group.children[0] as Mesh;
    if (mesh) assert.equal(ring, mesh);
    mesh = ring;
    const center = rotor.getWorldPosition(new Vector3());
    assert.ok(center.distanceTo(ring.position) < 1e-6);
    const up = rotor
      .localToWorld(new Vector3(0, 1, 0))
      .sub(center)
      .normalize();
    assert.ok(up.distanceTo(new Vector3(0, 1, 0).applyQuaternion(ring.quaternion)) < 1e-6);
    for (const side of [-1, 1]) {
      const pad = g.getObjectByName('turnJaw' + side)!.getWorldPosition(new Vector3());
      assert.ok(Math.abs(center.distanceTo(pad) - 0.1) < 1e-6);
    }
  }
  draw({ ...pose, progress: 0.12 + 0.88 * 0.52, processPayload: true, fixtureClosed: 1, hasCarrier: false });
  const tool = g.getObjectByName('ringCutter')!.getWorldPosition(new Vector3());
  const table = g.getObjectByName('table')!.localToWorld(new Vector3(0, 0.215, 0));
  assert.ok(Math.hypot(tool.x - table.x, tool.z - table.z) < 1e-6);
  assert.ok(Math.abs(table.y + 2 * partHalfHeight - tool.y - 0.027) < 1e-6);
  layer.dispose();
});
function near(a: XYZ, b: XYZ) {
  assert.ok(distance(a, b) < 1e-6, a.join(',') + ' / ' + b.join(','));
}
test('同一环件翻面、背面切削、归盘及返修，逐帧核对支承、交接和急停回放', () => {
  const p = acceptanceLine().p;
  p.order = p.orders![0].quantity = 1;
  const f = new Factory(p),
    r = p.devices.find((d) => d.id === arm)!;
  f.inspectNext('QC-01', 'rework');
  const observed = new Set<string>();
  let tray = 0,
    turns = 0,
    lastAngle = 0;
  for (let i = 0; i < 950 && !f.settled(); i++) {
    const prev = f.get_state();
    f.tick();
    f.check();
    const sim = f.state,
      u = sim.units[arm],
      j = u.job ?? prev.units[arm].job;
    const currFrame = sceneState(p, f.layout, sim);
    assert.equal(currFrame.trays.size, 6);
    const part = currFrame.parts.get(1);
    if (!part) continue;
    const held = sim.units[mill].active;
    if (
      held &&
      cncCycle(currFrame.stations[mill].progress).cut > 0 &&
      cncCycle(currFrame.stations[mill].progress).cut < 1
    ) {
      assert.equal(held.backUp, true);
      assert.equal(held.parkedAt, mill);
      assert.equal(currFrame.stations[mill].hasCarrier, false);
      assert.equal(currFrame.stations[mill].fixtureClosed, 1);
      assert.equal(cncCycle(currFrame.stations[mill].progress).doorClosed, 1);
      observed.add('cut');
    }
    if (!j) continue;
    const plan = selectedPlan(f.layout.plans[keyOfPlan(arm, j.from, j.to)], j.variant)!;
    const cell = plan.cell!,
      prior = prev.units[arm].job;
    const start = prior?.from === j.from ? prior.elapsed : 0,
      end = u.job?.elapsed ?? plan.duration;
    const before = sceneState(p, f.layout, prev);
    near(sceneState(p, f.layout, sim, prev, 0).parts.get(1)!.point, before.parts.get(1)!.point);
    near(sceneState(p, f.layout, sim, prev, 1).parts.get(1)!.point, part.point);
    const packet = Object.values(sim.units)
      .flatMap((a) => (a.active ? [a.active, ...a.queue] : a.queue))
      .find((x) => x.id === 1)!;
    if (!tray) tray = packet.tray!;
    assert.equal(packet.tray, tray);
    for (let k = 0; k <= 12; k++) {
      const t = start + ((end - start) * k) / 12;
      const s = sceneState(p, f.layout, sim, prev, k / 12),
        visible = s.parts.get(1)!;
      const pallet = s.trays.get(tray)!,
        robot = s.stations[arm],
        fixture = s.stations[mill];
      assert.ok(visible.angle! >= lastAngle - 1e-8);
      lastAngle = visible.angle!;
      if (t < plan.gripAt || t > plan.releaseAt) continue;
      const phase = cellPose(plan, t),
        tcp = tip(r, robot.joints);
      assert.equal(robot.hasCarrier, phase.carrier);
      assert.ok(visible.frontMachined);
      if (phase.atNest) {
        near(visible.point, cell.pivot);
        if (cell.nest && t > cell.nest.clear && t < cell.nest.turned) {
          assert.equal(robot.aperture, 1);
          assert.equal(fixture.turnClamp, 1);
          assert.ok(tcp[1] - cell.pivot[1] > 0.25);
          assert.equal(visible.angle, fixture.turnAngle);
          assert.equal(visible.backMachined, undefined);
          observed.add('turn');
        }
      } else if (phase.atDock) {
        near(visible.point, raised(cell.dock, carrierSeat));
        observed.add(plan.task === 'load' ? 'park' : 'reunite');
      } else {
        near(visible.point, raised(tcp, phase.carrier ? carrierSeat : -ringGripHeight));
        if (!phase.carrier && distance(visible.point, cell.dock) > 0.35) observed.add('bareCarry');
      }
      const docked = plan.task === 'load' ? t >= cell.dockTimes![0] : t <= cell.dockTimes![2];
      near(pallet.point, raised(docked ? cell.dock : tcp, -partHalfHeight));
      if (plan.task === 'unload') assert.equal(visible.backMachined, true);
    }
    if (cell.nest && start < cell.nest.turned && end === cell.nest.turned) turns++;
    if (cell.nest && end === cell.nest.clear + 1 && !observed.has('stop')) {
      f.setStopped(mill, true);
      const frozen = sceneState(p, f.layout, f.state),
        fork = new Factory(p, f.get_state(), f.layout);
      for (let n = 0; n < 4; n++) {
        f.tick();
        fork.tick();
      }
      assert.deepEqual(f.state, fork.state);
      const after = sceneState(p, f.layout, f.state);
      assert.deepEqual(after.parts.get(1), frozen.parts.get(1));
      assert.deepEqual(after.stations[arm], frozen.stations[arm]);
      assert.deepEqual(after.stations[mill], frozen.stations[mill]);
      f.setStopped(mill, false);
      observed.add('stop');
    }
    if (plan.task === 'load' && cell.backUp) {
      assert.equal(cell.nest, undefined);
      observed.add('B-rework');
    }
  }
  assert.deepEqual([...observed].sort(), ['B-rework', 'bareCarry', 'cut', 'park', 'reunite', 'stop', 'turn']);
  assert.deepEqual(
    [
      turns,
      f.state.good,
      f.state.reworks,
      f.state.units[arm].unloads,
      f.settled(),
      f.state.trayPools!['IN-01'].length,
    ],
    [1, 1, 1, 2, true, 6],
  );
});

test('自由布局的无托盘路线直接夹取环件，无法到达翻面座的路线不能预约', () => {
  const p = machineTendingDemo();
  delete p.devices[0].palletCount;
  delete p.circuits;
  p.devices = p.devices.filter((d) => d.id !== 'AGV-RT');
  for (const d of p.devices) {
    d.failure = 0;
    d.quality = 1;
  }
  p.order = p.orders![0].quantity = 1;
  const f = new Factory(parseProject(JSON.stringify(p)));
  assert.deepEqual(f.layout.issues, []);
  const load = f.layout.plans[keyOfPlan(arm, 'CNC-01', mill)];
  assert.ok(load.cell?.nest);
  assert.equal(load.cell.dockTimes, undefined);
  let cut = false;
  for (let i = 0; i < 500 && !f.settled(); i++) {
    f.tick();
    f.check();
    cut ||= !!f.state.units[mill].active?.backMachined;
  }
  assert.ok(cut && f.settled());
  assert.equal(f.state.good, 1);
  p.devices.find((d) => d.id === arm)!.travel = 30;
  const bad = compileLayout(p);
  assert.ok(bad.issues.length);
  assert.equal(bad.plans[keyOfPlan(arm, 'CNC-01', mill)], undefined);
});
