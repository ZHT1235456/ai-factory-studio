import * as T from 'three';
import type { Device } from '../../../simulation-core/project';
import { guardLeafCenter } from './cncGuard';
import { bindMecanum } from './mecanum';
import { blankGeometry, blankSteel, spacerGeometry, spacerSteel } from './blank';
import { isolationStroke } from '../../../simulation-core/sceneState';
import { blankThickness } from '../../../simulation-core/spacers';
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
import { vehicleMesh } from './vehicleShape';
import { bindVehicleCell } from './vehicleCell';

export function bindMotion(model: T.Object3D, d: Device) {
  if (d.vehicleRole) return bindVehicleCell(model);
  const node = (s: string) => model.getObjectByName(s);
  const drive = d.kind === 'agv' ? bindMecanum(model, d) : undefined;
  const feeder = d.kind === 'source' ? bindSource(model, d) : undefined;
  const chains = node('liftChains');
  const probe = node('thicknessProbe'),
    rejectHead = node('rejectPickup'),
    isolated = node('isolatedRings');
  const leftDoor = node('guardLeaf-1'),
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
    if (chains) chains.position.y = (p.chainLift ?? 0) * 0.046;
    if (probe) {
      const enter = smooth((p.progress - 0.3) / 0.13),
        leave = smooth((p.progress - 0.5) / 0.13);
      const top = 0.875 + (p.hasCarrier ? carrierSeat : 0) + (p.thickness ?? 4000) / 1e6;
      probe.position.y =
        1.15 - (1.15 - top) * (p.thickness ? (enter - leave) * (1 - smooth((p.eject ?? 0) / 0.15)) : 0);
    }
    if (rejectHead) {
      const t = p.eject ?? 0,
        stroke = isolationStroke(t);
      rejectHead.position.z = stroke.z * (1 - smooth((t - 0.92) / 0.08));
      const surface = 0.875 + carrierSeat + (p.thickness ?? 4000) / 1e6;
      rejectHead.position.y =
        surface + stroke.y + (1.24 - surface) * (1 - smooth(t / 0.16) + smooth((t - 0.84) / 0.08));
    }
    if (isolated) isolated.visible = !!p.isolated;
    if (table) {
      const cycle = cncCycle(p.progress);
      table.position.z = 0.02 + (cncLane - 0.02) * cycle.shuttle;
      table.position.y = 0.85 - 0.19 * cycle.shuttle;
      if (leftDoor && rightDoor) {
        leftDoor.position.x = guardLeafCenter(-1, cycle.doorClosed);
        rightDoor.position.x = guardLeafCenter(1, cycle.doorClosed);
      }
      const cut = p.processPayload === false ? 0 : cycle.cut;
      if (spindle) {
        const depth = d.finishBore ? 0.027 : 0.008;
        const face =
          1.065 +
          ((p.thickness ? p.thickness / 1e6 : 2 * partHalfHeight - depth) +
            (p.hasCarrier ? carrierSeat : 0)) /
            scales(d)[1];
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
  const meshes = new Map<number, T.Mesh>();
  const kitJigs = new Map<number, T.Mesh>();
  const ring = spacerGeometry();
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
    for (const [id, jig] of kitJigs)
      if (!parts.get(id)?.kitCarrier) {
        group.remove(jig);
        kitJigs.delete(id);
      }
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
      thickness,
      vehicleShape,carId,yaw,kitCarrier,
    } of parts.values()) {
      let m = meshes.get(id);
      if(m && m.userData.shape!==vehicleShape){group.remove(m);meshes.delete(id);m=undefined;}
      if (!m) {
        m = vehicleShape?vehicleMesh(vehicleShape):new T.Mesh(profiles[0], blankSteel);
        m.userData.shape=vehicleShape;
        m.name = '工件 #' + id;
        m.userData.part = id;
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
        meshes.set(id, m);
      }
      m.userData.owner = owner;
      if (vehicleShape) {
        m.userData.carId = carId;
        m.position.set(...point);
        m.rotation.y = yaw ?? 0;
        if (kitCarrier) {
          let jig = kitJigs.get(id);
          if (!jig) {
            jig = vehicleMesh(vehicleShape, true);
            jig.userData.part = id;
            kitJigs.set(id, jig);
            group.add(jig);
          }
          jig.userData.owner = owner;
          jig.position.set(...kitCarrier.point);
          jig.rotation.y = kitCarrier.yaw;
        }
        continue;
      }
      m.geometry =
        thickness === undefined ? profiles[Number(!!frontMachined) + 2 * Number(!!finishMachined)] : ring;
      m.material = thickness === undefined ? blankSteel : spacerSteel;
      m.scale.y = thickness === undefined ? 1 : thickness / (blankThickness * 1e6);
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
      trayGeo.dispose();
      ring.dispose();
      trayMat.dispose();
      group.clear();
      meshes.clear();
      kitJigs.clear();
    },
  };
}
