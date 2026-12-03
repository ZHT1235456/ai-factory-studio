import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Mesh, Vector3 } from 'three';
import { acceptanceLine } from '../simulation-core/dispatch';
import { Factory } from '../simulation-core/engine';
import { atArm, keyOfPlan, tip } from '../simulation-core/armMotion';
import {
  carrierLipBase,
  carrierNeck,
  carrierRadius,
  carrierSeat,
  distance,
  partHalfHeight,
  partRadius,
  support,
} from '../simulation-core/geometry';
import { jawAngle, jawHalfDepth, padTop } from '../simulation-core/gripper';
import { compileLayout, edgeKey } from '../simulation-core/layout';
import { machineTendingDemo, parseProject } from '../simulation-core/project';
import { sceneState } from '../simulation-core/sceneState';
import { buildAsset } from '../frontend/src/procedural';
import { bindMotion } from '../frontend/src/procedural/motion';

const arm = 'RB-01',
  feed = 'CNC-01',
  mill = 'CNC-02',
  belt = 'CV-02';
function advance(f: Factory, until: () => boolean, limit: number) {
  for (let i = 0; i < limit && !until(); i++) {
    f.tick();
    f.check();
  }
  assert.ok(until(), '未到达预期工序，仿真秒 ' + f.state.t);
}

test('机械臂停机时毛坯留在来料台，加工完成的工件留在工装，恢复后继续履行原工单', () => {
  const f = legacyPalletCell(),
    units = f.state.units;
  f.setStopped(arm, true);
  advance(f, () => f.state.t === 200, 200);
  const load = f.layout.plans[keyOfPlan(arm, feed, mill)];
  assert.deepEqual(
    [units[feed].active?.id, units[mill].busy, units[belt].completed, f.state.good],
    [1, 0, 0, 0],
  );
  const tray = units[feed].active!.tray!;
  const visible = () => sceneState(f.p, f.layout, f.state);
  assert.ok(
    distance(visible().trays.get(tray)!.point, [load.pick[0], load.pick[1] - partHalfHeight, load.pick[2]]) <
      1e-6,
  );
  f.setStopped(arm, false);
  advance(f, () => units[mill].active?.id === 1 && units[mill].remaining > 0 && !units[arm].job, 100);
  f.setStopped(arm, true);
  advance(f, () => !!units[mill].active?.finishMachined, 50);
  const machined = f.state.t;
  advance(f, () => f.state.t === machined + 40, 40);
  assert.equal(units[mill].active?.id, 1);
  assert.deepEqual(
    [units[arm].loads, units[arm].unloads ?? 0, units[belt].completed, f.state.good],
    [1, 0, 0, 0],
  );
  assert.equal(visible().stations[mill].fixtureClosed, 1);
  assert.ok(
    distance(visible().parts.get(1)!.point, [load.place[0], load.place[1] + carrierSeat, load.place[2]]) <
      1e-6,
  );
  f.setStopped(arm, false);
  advance(f, () => f.settled(), 1600);
  assert.deepEqual(
    [units[arm].loads, units[arm].unloads, f.state.good, f.state.created, f.state.trayPools!['IN-01'].length],
    [20, 20, 20, 20, 6],
  );
});

// Saved single-fixture projects grip the carrier neck and machine with the carrier present.
function legacyPalletCell() {
  const p = acceptanceLine().p;
  delete p.devices.find(d => d.id === mill)!.backFace;
  return new Factory(p);
}

test('单工装必须双向接臂，两段受支承的取放路线不能拼成绕过精加工的捷径', () => {
  const p = parseProject(JSON.stringify(machineTendingDemo()));
  const layout = compileLayout(p);
  assert.deepEqual(layout.issues, []);
  const load = layout.plans[keyOfPlan(arm, feed, mill)],
    unload = layout.plans[keyOfPlan(arm, mill, belt)];
  assert.deepEqual(
    Object.values(layout.plans)
      .map((p) => p.task)
      .sort(),
    ['load', 'unload'],
  );
  assert.deepEqual(load.place, unload.pick);
  assert.deepEqual(unload.pick, support(p.devices.find((d) => d.id === mill)!, 0.5));
  assert.ok(distance(load.pick, support(p.devices.find((d) => d.id === feed)!, 1)) > carrierRadius + 0.06);
  assert.ok(distance(unload.place, support(p.devices.find((d) => d.id === belt)!, 0)) > carrierRadius + 0.06);
  p.links.push([mill, belt]);
  assert.equal(compileLayout(p).edges[edgeKey(mill, belt)], undefined);
  p.links = p.links.filter(([a, b]) => a !== mill || b !== arm);
  p.circuits = p.circuits!.filter((c) => c.kind !== 'rework');
  const broken = compileLayout(p);
  assert.ok(broken.issues.some((i) => i.message.includes('双向连接')));
  assert.equal(broken.plans[keyOfPlan(arm, feed, mill)], undefined);
  assert.equal(broken.plans[keyOfPlan(arm, feed, belt)], undefined);
});

test('同一件工件的上料、工装夹紧、加工、松夹和下料逐帧交接，带件急停保持原位', () => {
  const f = legacyPalletCell(),
    r = f.p.devices.find((d) => d.id === arm)!;
  const operations = new Set<string>();
  let frozen = false,
    tray: number | undefined;
  for (let i = 0; i < 180 && f.state.units[belt].completed === 0; i++) {
    const prev = f.get_state();
    f.tick();
    f.check();
    const u = f.state.units[arm],
      j = u.job;
    if (!j || j.partId !== 1) continue;
    const plan = f.layout.plans[keyOfPlan(arm, j.from, j.to)];
    if (plan.task === 'load' && j.elapsed < plan.gripAt) tray = f.state.units[feed].active!.tray;
    const [start, end] = plan.fixtureAt!;
    if (plan.task === 'load') assert.equal(f.state.units[mill].busy, 0);
    else assert.ok(sceneState(f.p, f.layout, f.state).parts.get(1)?.finishMachined);
    for (let k = 0; k <= 10; k++) {
      const alpha = k / 10,
        t =
          prev.units[arm].job?.partId === 1
            ? prev.units[arm].job!.elapsed + (j.elapsed - prev.units[arm].job!.elapsed) * alpha
            : 0;
      const s = sceneState(f.p, f.layout, f.state, prev, alpha),
        grip = s.stations[arm],
        fixture = s.stations[mill];
      const work = s.parts.get(1)!,
        pallet = s.trays.get(tray!)!;
      assert.ok(
        distance(work.point, [
          pallet.point[0],
          pallet.point[1] + partHalfHeight + carrierSeat,
          pallet.point[2],
        ]) < 1e-6,
      );
      if (t >= plan.gripAt && t <= plan.releaseAt) {
        const tcp = tip(r, grip.joints);
        assert.ok(distance(work.point, [tcp[0], tcp[1] + carrierSeat, tcp[2]]) < 1e-6);
      }
      if (t > start && t < end) {
        assert.equal(grip.aperture, 0);
        assert.ok(fixture.fixtureClosed! > 0 && fixture.fixtureClosed! < 1);
        operations.add(plan.task!);
      }
      if (plan.task === 'load' && t >= end) assert.equal(fixture.fixtureClosed, 1);
      if (plan.task === 'unload' && t >= end) assert.equal(fixture.fixtureClosed, 0);
    }
    if (!frozen && j.elapsed === plan.gripAt + 1) {
      const before = sceneState(f.p, f.layout, f.state);
      f.setStopped(arm, true);
      for (let pause = 0; pause < 9; pause++) f.tick();
      const after = sceneState(f.p, f.layout, f.state);
      assert.deepEqual(after.parts.get(1), before.parts.get(1));
      assert.deepEqual(after.stations[arm], before.stations[arm]);
      assert.deepEqual(after.trays.get(tray!), before.trays.get(tray!));
      f.setStopped(arm, false);
      frozen = true;
    }
  }
  assert.deepEqual([...operations].sort(), ['load', 'unload']);
  assert.equal(frozen, true);
  assert.ok(f.state.units[belt].completed > 0);
});

test('实际夹爪网格在整个搬运段保持向下，V 形夹面贴合工件和托盘凸缘下的定位颈', () => {
  const p = legacyPalletCell().p,
    plans = Object.values(compileLayout(p).plans),
    robot = p.devices.find((d) => d.id === arm)!;
  for (const resized of [false, true]) {
    const d = resized
      ? {
          ...robot,
          width: robot.width * 0.91,
          height: robot.height * 1.1,
          depth: robot.depth * 1.13,
          yaw: 137,
        }
      : robot;
    const asset = buildAsset(d),
      root = new Group();
    root.add(asset);
    root.position.set(d.x, 0, d.z);
    root.rotation.y = (d.yaw * Math.PI) / 180;
    const draw = bindMotion(asset, d);
    for (const plan of plans)
      for (const carrier of [false, true]) {
        const radius = carrier ? carrierNeck : partRadius;
        const last = plan.stops.find((s) => s.label === '松开夹爪')!;
        for (let t = plan.gripAt; t <= last.t - 1; t += 0.25) {
          const pose = atArm(plan, t);
          draw({
            joints: pose.joints,
            aperture: 0,
            hasCarrier: carrier,
            phase: pose.label,
            progress: 0,
            position: [d.x, d.z],
          });
          root.updateMatrixWorld(true);
          const center = new Vector3(...tip(d, pose.joints));
          for (const sign of [-1, 1]) {
            const pad = asset.getObjectByName('jawPad' + sign) as Mesh;
            const apex = pad.localToWorld(new Vector3()),
              expectedTop = center.y - padTop;
            assert.ok(Math.abs(apex.y - expectedTop) < 1e-6);
            if (carrier) assert.ok(Math.abs(apex.y - (center.y - partHalfHeight + carrierLipBase)) < 1e-6);
            for (const side of [-1, 1]) {
              const edge = pad.localToWorld(
                new Vector3(-sign * Math.tan(jawAngle) * jawHalfDepth, 0, side * jawHalfDepth),
              );
              assert.ok(Math.abs(edge.y - apex.y) < 1e-6);
              const dir = edge.clone().sub(apex),
                axis = center.clone().setY(apex.y).sub(apex);
              const f = axis.dot(dir) / dir.lengthSq();
              assert.ok(f > 0 && f < 1);
              assert.ok(Math.abs(axis.addScaledVector(dir, -f).length() - radius) < 1e-6);
            }
          }
        }
      }
  }
});
