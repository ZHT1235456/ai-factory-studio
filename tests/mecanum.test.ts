import assert from 'node:assert/strict';
import test from 'node:test';
import { InstancedMesh, Matrix4, Vector3 } from 'three';
import { buildAsset } from '../frontend/src/procedural';
import { bindMotion } from '../frontend/src/procedural/motion';
import { Factory } from '../simulation-core/engine';
import { loadEnd, unloadStart } from '../simulation-core/carrier';
import { device, type Device, type Point, type Project } from '../simulation-core/project';
import { sceneState, type DevicePose } from '../simulation-core/sceneState';

const wheels = ['frontLeftWheel', 'frontRightWheel', 'rearLeftWheel', 'rearRightWheel'];
const rightwardSigns = [-1, 1, 1, -1];
function cartAsset(d: Device) {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }),
    },
  });
  return buildAsset(d);
}
function close(actual: number, expected: number, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
}

test('四角斜辊按 X 形布置，改变车身长宽高后整个转动周期仍接地', () => {
  for (const [width, height, depth] of [
    [1.5, 0.62, 0.9],
    [1.85, 1, 0.71],
    [0.92, 0.29, 1.3],
  ]) {
    const d = Object.assign(device('agv', 'AGV'), { width, height, depth, scale: 1.17 });
    const model = cartAsset(d);
    for (const [i, name] of wheels.entries()) {
      const hub = model.getObjectByName(name)!;
      const rollers = hub.children.find(
        (o) => o instanceof InstancedMesh && o.geometry.type === 'LatheGeometry',
      ) as InstancedMesh;
      assert.equal(rollers.count, 8);
      const m = new Matrix4(),
        axis = new Vector3(),
        radial = new Vector3();
      for (let j = 0; j < rollers.count; j++) {
        rollers.getMatrixAt(j, m);
        radial.setFromMatrixPosition(m).normalize();
        axis.set(0, 1, 0).transformDirection(m);
        close(axis.dot(radial), 0);
        close(axis.z, rightwardSigns[i] * Math.SQRT1_2);
        close(axis.x * radial.y - axis.y * radial.x, Math.SQRT1_2);
      }
      // Measure tread vertices, including the change from one contact roller to the next.
      const vertices = rollers.geometry.getAttribute('position'),
        p = new Vector3();
      for (let k = 0; k <= 20; k++) {
        hub.rotation.z = ((Math.PI / 4) * k) / 20;
        model.updateMatrixWorld(true);
        let bottom = Infinity;
        for (let j = 0; j < rollers.count; j++) {
          rollers.getMatrixAt(j, m);
          m.premultiply(rollers.matrixWorld);
          for (let n = 0; n < vertices.count; n++) {
            p.fromBufferAttribute(vertices, n).applyMatrix4(m);
            bottom = Math.min(bottom, p.y);
            assert.ok(Math.abs(p.z) <= (d.depth * d.scale) / 2);
          }
        }
        close(bottom, 0, 0.00065 * d.scale);
      }
    }
  }
});

test('旋转过的自建车体按实际滚动半径分解纵移、横移与斜移，回放姿态与采样顺序无关', () => {
  const d = Object.assign(device('agv', 'CART', 7, -4), { yaw: 37, height: 0.43, scale: 1.4 });
  const model = cartAsset(d),
    move = bindMotion(model, d);
  model.updateMatrixWorld(true);
  const radius = model.getObjectByName(wheels[0])!.getWorldPosition(new Vector3()).y;
  const yaw = (d.yaw * Math.PI) / 180;
  for (const [forward, right] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [0.8, 0.8],
    [1, -1],
    [-0.7, 0],
    [0, 1],
    [0, 0],
  ]) {
    const position: Point = [
      d.x + forward * Math.cos(yaw) + right * Math.sin(yaw),
      d.z - forward * Math.sin(yaw) + right * Math.cos(yaw),
    ];
    move({ position, progress: 0, joints: [], phase: '', aperture: 1 });
    for (const [i, name] of wheels.entries())
      close(model.getObjectByName(name)!.rotation.z * radius, -forward + right * rightwardSigns[i]);
  }
});

test('转角路线的负载行驶、人工停机、卸货和空返逐帧驱动同一组车轮', () => {
  const cart = device('agv', 'CART', 1.85, 0);
  cart.route = [
    [0, 0],
    [0, 4],
    [3, 4],
    [3, 7],
  ];
  const p: Project = {
    version: 1,
    seed: 37,
    name: '全向交接',
    order: 1,
    devices: [device('source', 'IN'), cart, device('sink', 'OUT', 6.65, 7)],
    links: [
      ['IN', 'CART'],
      ['CART', 'OUT'],
    ],
  };
  for (const d of p.devices) d.failure = 0;
  const f = new Factory(p),
    model = cartAsset(cart),
    move = bindMotion(model, cart);
  assert.deepEqual(f.layout.issues, []);
  model.updateMatrixWorld(true);
  const radius = model.getObjectByName(wheels[0])!.getWorldPosition(new Vector3()).y;
  const sample = (pose: DevicePose) => {
    move(pose);
    return wheels.map((name) => model.getObjectByName(name)!.rotation.z);
  };
  let lastPosition: Point = [cart.x, cart.z],
    lastAngles = [0, 0, 0, 0];
  let held = false,
    sideways = false,
    forward = false,
    returning = false,
    dwell = false;
  for (let tick = 0; tick < 140 && !f.settled(); tick++) {
    if (!held && f.state.units.CART.active && f.state.units.CART.position[1] > 0.5) {
      f.setStopped('CART', true);
      const prior = f.get_state();
      for (let pause = 0; pause < 4; pause++) f.tick();
      const frozen = sceneState(p, f.layout, f.state, prior, 0.5).stations.CART;
      assert.deepEqual(frozen.position, lastPosition);
      assert.deepEqual(sample(frozen), lastAngles);
      f.setStopped('CART', false);
      held = true;
    }
    const before = f.get_state();
    f.tick();
    for (let j = 1; j <= 4; j++) {
      const scene = sceneState(p, f.layout, f.state, before, j / 4),
        pose = scene.stations.CART;
      const angles = sample(pose),
        dx = pose.position[0] - lastPosition[0],
        dz = pose.position[1] - lastPosition[1];
      for (let i = 0; i < 4; i++) close(radius * (angles[i] - lastAngles[i]), -dx + rightwardSigns[i] * dz);
      sideways ||= dz > 1e-4;
      forward ||= dx > 1e-4;
      returning ||= dz < -1e-4;
      dwell ||= !!before.units.CART.active && !dx && !dz;
      if (before.units.CART.active && pose.progress >= loadEnd && pose.progress <= unloadStart) {
        const load = scene.parts.get(before.units.CART.active.id)!;
        close(load.point[0], pose.position[0]);
        close(load.point[2], pose.position[1]);
      }
      lastPosition = pose.position;
      lastAngles = angles;
    }
  }
  assert.ok(held && sideways && forward && returning && dwell && f.settled());
  assert.equal(f.state.good, 1);
  assert.deepEqual(lastPosition, [cart.x, cart.z]);
  for (const angle of lastAngles) close(angle, 0);
});
