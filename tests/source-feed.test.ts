import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { buildAsset } from '../frontend/src/procedural';
import { bindMotion } from '../frontend/src/procedural/motion';
import { Factory } from '../simulation-core/engine';
import { acceptanceLine } from '../simulation-core/dispatch';
import {
  carrierSeat,
  distance,
  partHalfHeight,
  partRadius,
  support,
  type XYZ,
} from '../simulation-core/geometry';
import { device, type Project } from '../simulation-core/project';
import { sceneState, type DevicePose } from '../simulation-core/sceneState';
import { feedDimensions, feedLocal, feedObstruction, feedWorld } from '../simulation-core/sourceFeed';

function close(a: XYZ, b: XYZ) {
  assert.ok(distance(a, b) < 1e-6, JSON.stringify([a, b]));
}
function preview(d: ReturnType<typeof device>) {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }),
    },
  });
  const root = new Group(),
    model = buildAsset(d),
    animate = bindMotion(model, d);
  root.add(model);
  root.position.set(d.x, 0, d.z);
  root.rotation.y = (d.yaw * Math.PI) / 180;
  return {
    move(pose: DevicePose) {
      animate(pose);
      root.updateMatrixWorld(true);
    },
    at(name: string): XYZ {
      return model.getObjectByName(name)!.getWorldPosition(new Vector3()).toArray();
    },
    visible(name: string) {
      return model.getObjectByName(name)!.visible;
    },
  };
}

test('开工前的毛坯接续为同一位置的工件，夹爪、分盘叉、托盘与实际辊面逐帧对齐', () => {
  for (const carried of [false, true]) {
    const source = device('source', 'IN', 3, -2);
    Object.assign(source, { yaw: 31, scale: 1.12, width: 2.1, depth: 1.65, height: 1.36, failure: 0 });
    if (carried) source.palletCount = 2;
    const belt = device('conveyor', 'CV'),
      [endX, endY, endZ] = support(source, 1);
    belt.yaw = source.yaw;
    belt.height *= (endY - partHalfHeight) / 0.875;
    belt.failure = 0;
    const [inX, , inZ] = support(belt, 0);
    belt.x = endX - inX;
    belt.z = endZ - inZ;
    const sink = device('sink', 'OUT');
    sink.yaw = belt.yaw;
    sink.height *= (endY - partHalfHeight) / 0.875;
    const tail = support(belt, 1),
      input = support(sink, 0);
    sink.x = tail[0] - input[0];
    sink.z = tail[2] - input[2];
    const p: Project = {
      version: 1,
      seed: 2,
      order: 1,
      name: '备料交接',
      devices: [source, belt, sink],
      links: [
        ['IN', 'CV'],
        ['CV', 'OUT'],
      ],
    };
    if (carried) {
      const cart = device('agv', 'RETURN');
      cart.yaw = source.yaw;
      cart.height *= (endY - partHalfHeight) / 0.875;
      const start = feedLocal(source, support(sink, 1))[0] + cart.width / 2;
      const dock = feedWorld(source, [start, 0, 0]);
      cart.x = dock[0];
      cart.z = dock[2];
      const travel = feedDimensions(source).left - cart.width / 2 - start;
      cart.route = [
        [0, 0],
        [0, 2.6],
        [travel, 2.6],
        [travel, 0],
      ];
      p.devices.push(cart);
      p.circuits = [{ kind: 'pallet', stops: ['OUT', 'RETURN', 'IN'] }];
    }
    const f = new Factory(p),
      asset = preview(source),
      h = feedDimensions(source);
    const idle = sceneState(p, f.layout, f.state);
    assert.deepEqual(f.layout.issues, []);
    asset.move(idle.stations.IN);
    const staged = asset.at('stagedBlank');
    const columnStart = asset.at('rawColumn');
    assert.equal(idle.parts.size, 0);
    if (carried) close(asset.at('trayFork'), idle.trays.get(2)!.point);
    const initial = f.get_state();
    f.tick();
    const first = sceneState(p, f.layout, f.state);
    asset.move(first.stations.IN);
    close(staged, first.parts.get(1)!.point);
    assert.equal(asset.visible('stagedBlank'), false);
    const beforeBirth = sceneState(p, f.layout, f.state, initial, 0.99);
    asset.move(beforeBirth.stations.IN);
    assert.equal(asset.visible('stagedBlank'), true);
    close(asset.at('stagedBlank'), staged);
    const phases = new Set<string>();
    let lastDrive = 0;
    while (f.state.units.IN.active && f.state.t < 40) {
      const before = f.get_state();
      f.tick();
      for (let k = 0; k < 40; k++) {
        const frame = sceneState(p, f.layout, f.state, before, k / 40);
        const station = frame.stations.IN,
          feed = station.feed!,
          progress = station.progress;
        const work = frame.parts.get(1)!.point;
        asset.move(station);
        phases.add(station.phase);
        const column = asset.at('rawColumn');
        close(column, [columnStart[0], columnStart[1] - 2 * partHalfHeight * feed.drop, columnStart[2]]);
        if (feed.index < 1) assert.equal(feed.drop, 0);
        if (progress > 0.86) {
          // The next stored blank lands exactly where the bottom blank started.
          close([column[0], column[1] + 2 * partHalfHeight, column[2]], columnStart);
        }
        assert.ok(feed.feedTravel >= lastDrive - 1e-8);
        lastDrive = feed.feedTravel;
        if (progress < 0.14) close(work, staged);
        if (progress >= 0.14 && progress <= 0.54) {
          close(asset.at('blankTool'), work);
          for (const name of ['blankJawL', 'blankJawR'])
            assert.ok(Math.abs(distance(asset.at(name), work) - partRadius - 0.011) < 1e-6);
        }
        if (carried) {
          const tray = frame.trays.get(2)!.point;
          if (progress < 0.3) close(asset.at('trayFork'), tray);
          if (progress > 0.38) assert.ok(Math.abs(tray[1] - h.deck) < 1e-7);
          if (progress >= 0.54) close(work, [tray[0], tray[1] + partHalfHeight + carrierSeat, tray[2]]);
          assert.equal(frame.trays.size, 2);
          if (progress < 0.74) assert.ok(frame.trays.get(1)!.point[1] > h.deck + 0.08);
        } else if (progress >= 0.54) {
          assert.ok(Math.abs(work[1] - h.deck - partHalfHeight) < 1e-7);
        }
      }
      if (f.state.t === 2) {
        f.setStopped('IN', true);
        const stopped = f.get_state();
        for (let k = 0; k < 3; k++) f.tick();
        const frozen = sceneState(p, f.layout, f.state, stopped, 0.7);
        assert.deepEqual(frozen.stations.IN.feed, sceneState(p, f.layout, stopped).stations.IN.feed);
        f.setStopped('IN', false);
      }
    }
    assert.equal(phases.size, 4);
    const done = sceneState(p, f.layout, f.state);
    assert.equal(done.parts.get(1)!.owner, 'CV');
    asset.move(done.stations.IN);
    close(asset.at('stagedBlank'), staged);
    close(done.parts.get(1)!.point, [endX, endY + (carried ? carrierSeat : 0), endZ]);
    assert.ok(Math.abs(done.stations.IN.feed!.feedTravel - (h.right - h.x)) < 1e-7);
    const restored = new Factory(p, f.get_state(), f.layout);
    assert.deepEqual(sceneState(p, f.layout, restored.state), done);
  }
});

test('回程盘走入料辊道并由横移叉收回；返修件只过站，毛坯留在备料位', () => {
  const f = acceptanceLine(),
    d = f.p.devices.find((d) => d.kind === 'source')!,
    h = feedDimensions(d);
  f.inspectNext('QC-01', 'rework');
  let stowed = 0,
    through = false;
  for (let k = 0; k < 2400 && !f.settled(); k++) {
    const before = f.get_state(),
      item = before.units[d.id].active;
    f.tick();
    f.check();
    if (!item?.entry) continue;
    for (let step = 0; step < 10; step++) {
      const frame = sceneState(f.p, f.layout, f.state, before, step / 10),
        pose = frame.stations[d.id],
        feed = pose.feed!;
      assert.equal(feed.index, 0);
      assert.equal(feed.drop, 0);
      assert.equal(feed.grip, 0);
      if (item.id > 0) {
        through = true;
        assert.equal(feed.mode, 'pass');
        assert.equal(frame.parts.get(item.id)!.owner, d.id);
      } else {
        const t = pose.progress,
          point = feedLocal(d, frame.trays.get(item.tray!)!.point);
        if (t < 0.42) assert.ok(Math.abs(point[2]) < 1e-6);
        if (t > 0.55) close(point, [h.x, feed.forkY, feed.forkZ]);
      }
    }
    if (item.id < 0 && f.state.trayPools![d.id].includes(item.tray!)) {
      stowed++;
      close(
        sceneState(f.p, f.layout, f.state).trays.get(item.tray!)!.point,
        feedWorld(d, [h.x, h.shelf, h.bankZ]),
      );
    }
  }
  assert.ok(through && stowed >= 20 && f.settled());
});

test('装不下标准毛坯的供给站在投料前报告净空问题', () => {
  const d = device('source', 'IN');
  d.depth = 0.2;
  assert.match(feedObstruction(d)!, /净空/);
  const f = new Factory({ version: 1, seed: 3, order: 1, name: '窄供给站', devices: [d], links: [] });
  for (let i = 0; i < 12; i++) f.tick();
  assert.equal(f.state.created, 0);
});
