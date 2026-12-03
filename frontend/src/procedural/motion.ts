import * as T from 'three';
import type { Device } from '../../../simulation-core/project';
import { axes } from '../../../simulation-core/kinematics';
import { jawPosition, padTop, toolMount } from '../../../simulation-core/gripper';
import { guardLeafCenter } from './cncGuard';
import { bindMecanum } from './mecanum';
import { blankGeometry, blankSteel } from './blank';
import { bindSource } from './source';
import {
  assemblyDeck,
  assemblyPress,
  carrierHeight,
  carrierLipBase,
  carrierNeck,
  carrierRadius,
  carrierSeat,
  cncLane,
  cncCycle,
  partHalfHeight,
  partRadius,
  pressClearance,
  pressGuideBottom,
  scales,
  smooth,
} from '../../../simulation-core/geometry';
import type { DevicePose, VisiblePart } from '../../../simulation-core/sceneState';

export function bindMotion(model: T.Object3D, d: Device) {
  const node = (s: string) => model.getObjectByName(s);
  const drive = d.kind === 'agv' ? bindMecanum(model, d) : undefined;
  const feeder = d.kind === 'source' ? bindSource(model, d) : undefined;
  const joints = d.kind === 'robot' ? axes.map((_, i) => node('joint' + i)) : [];
  const tool = node('parallelGripper'),
    turnRotor = node('turnRotor'),
    turnJaws = [node('turnJaw-1'), node('turnJaw1')],
    palm = node('gripperPalm'),
    fingers = [node('finger-1'), node('finger1')],
    shanks = [node('shank-1'), node('shank1')],
    clamps = [node('fixtureJaw-1'), node('fixtureJaw1')],
    leftDoor = node('guardLeaf-1'),
    rightDoor = node('guardLeaf1'),
    spindle = node('spindle'),
    rotor = node('spindleRotor'),
    press = node('assemblyRam'),
    table = node('table'),
    lift = node('lift'),
    stack = node('stacker');
  return (p: DevicePose) => {
    drive?.(p.position);
    if (feeder && p.feed) feeder(p.feed);
    if (turnRotor) {
      turnRotor.rotation.x = p.turnAngle ?? 0;
      for (let i = 0; i < 2; i++)
        turnJaws[i]!.position.x = (i ? 1 : -1) * (partRadius + (1 - (p.turnClamp ?? 0)) * 0.062);
    }
    for (let i = 0; i < joints.length; i++)
      if (joints[i]) joints[i]!.rotation[axes[i]] = T.MathUtils.degToRad(p.joints[i]);
    if (tool && palm) {
      const mount = toolMount(d, p.joints);
      tool.matrixAutoUpdate = false;
      tool.matrix.copy(mount.matrix);
      tool.matrixWorldNeedsUpdate = true;
      const thickness = Math.min(0.068, -mount.back * 0.4);
      palm.position.y = mount.back + thickness / 2;
      palm.scale.y = thickness;
      const shankStart = mount.back + thickness * 0.8;
      const jaw = jawPosition(!!p.hasCarrier, p.aperture, mount.maxOpening);
      for (let i = 0; i < 2; i++) {
        fingers[i]!.position.x = (i === 0 ? -1 : 1) * jaw;
        shanks[i]!.position.y = (shankStart + padTop + 0.005) / 2;
        shanks[i]!.scale.y = padTop + 0.005 - shankStart;
      }
    }
    if (table) {
      if (d.robotTended) {
        const jaw =
          (p.hasCarrier ? 0.13 : partRadius) / scales(d)[0] + 0.037 + (1 - (p.fixtureClosed ?? 0)) * 0.075;
        for (let i = 0; i < 2; i++) if (clamps[i]) clamps[i]!.position.x = (i ? 1 : -1) * jaw;
      }
      const cycle = cncCycle(p.progress);
      table.position.z = 0.02 + (cncLane - 0.02) * cycle.shuttle;
      table.position.y = 0.85 - 0.19 * cycle.shuttle;
      if (leftDoor && rightDoor) {
        leftDoor.position.x = guardLeafCenter(-1, cycle.doorClosed);
        rightDoor.position.x = guardLeafCenter(1, cycle.doorClosed);
      }
      const cut = p.processPayload === false ? 0 : cycle.cut;
      if (spindle) {
        const depth = d.backFace ? 0.027 : d.robotTended ? 0.004 : 0.008;
        const face = 1.065 + (2 * partHalfHeight + (p.hasCarrier ? carrierSeat : 0) - depth) / scales(d)[1];
        const plunge = Math.max(0, 1.87 - 0.55 - face);
        spindle.position.y = 1.87 - plunge * Math.sin(Math.PI * cut) ** 2;
      }
      if (rotor) rotor.rotation.y = 8 * Math.PI * smooth(cut);
    }
    if (press) {
      const sy = scales(d)[1];
      const face = assemblyDeck + (2 * partHalfHeight + (p.hasCarrier ? carrierSeat : 0)) / sy;
      const top = Math.min(pressGuideBottom, Math.max(1.3, face + pressClearance / sy));
      const stroke = p.processPayload === false ? 0 : assemblyPress(p.progress);
      press.position.y = top - (top - face) * stroke;
    }
    if (lift) lift.position.y = 0.35 + Math.sin(p.progress * Math.PI) * 1.7;
    if (stack) stack.position.x = -0.8 + Math.sin(p.progress * Math.PI) * 1.6;
  };
}
// One scene object follows one workpiece ID throughout its entire life.
export function workpieceLayer() {
  const group = new T.Group(),
    profiles = [blankGeometry(), blankGeometry(true), blankGeometry(false, true), blankGeometry(true, true)];
  const finished = new T.MeshStandardMaterial({ color: '#c5dcdf', roughness: 0.19, metalness: 0.82 });
  const meshes = new Map<number, T.Mesh>();
  const carrierProfile = [
    [0.015, 0],
    [0.127, 0],
    [0.13, 0.003],
    [0.13, 0.021],
    [carrierNeck, 0.028],
    [carrierNeck, carrierLipBase],
    [carrierRadius, carrierLipBase],
    [carrierRadius, carrierHeight - 0.003],
    [carrierRadius - 0.003, carrierHeight],
    [0.107, carrierHeight],
    [0.104, carrierHeight - 0.004],
    [0.104, carrierSeat],
    [0.03, carrierSeat],
    [0.03, 0.028],
    [0.027, 0.033],
    [0.015, 0.033],
    [0.015, 0],
  ];
  const trayGeo = new T.LatheGeometry(
    carrierProfile.map(([x, y]) => new T.Vector2(x, y)),
    64,
  );
  const trayMat = new T.MeshStandardMaterial({ color: '#eab34f', metalness: 0.5, roughness: 0.34 });
  function update(parts: Map<number, VisiblePart>, trays?: Map<number, VisiblePart>) {
    for (const [id, m] of meshes)
      if (id < 0 ? !trays?.has(-id) : !parts.has(id)) {
        group.remove(m);
        meshes.delete(id);
      }
    for (const {
      id,
      owner,
      point,
      finishMachined,
      frontMachined,
      backMachined,
      angle,
      axisYaw,
    } of parts.values()) {
      let m = meshes.get(id);
      if (!m) {
        m = new T.Mesh(profiles[0], blankSteel);
        m.name = '工件 #' + id;
        m.userData.part = id;
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
        meshes.set(id, m);
      }
      m.userData.owner = owner;
      m.geometry = profiles[Number(!!frontMachined) + 2 * Number(!!backMachined)];
      m.material = finishMachined && !backMachined ? finished : blankSteel;
      const yaw = axisYaw ?? 0;
      m.quaternion.setFromAxisAngle(new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), angle ?? 0);
      m.position.set(...point);
    }
    if (trays)
      for (const { id, owner, point } of trays.values()) {
        let mesh = meshes.get(-id);
        if (!mesh) {
          mesh = new T.Mesh(trayGeo, trayMat);
          mesh.name = '周转托盘 P' + id;
          mesh.userData.tray = id;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          meshes.set(-id, mesh);
          group.add(mesh);
        }
        mesh.userData.owner = owner;
        mesh.position.set(...point);
      }
  }
  return {
    group,
    update,
    dispose() {
      profiles.forEach((geo) => geo.dispose());
      finished.dispose();
      trayGeo.dispose();
      trayMat.dispose();
      group.clear();
      meshes.clear();
    },
  };
}
