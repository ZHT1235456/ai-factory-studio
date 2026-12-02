import { Matrix4, Vector3 } from 'three';
import { forward, toolLength } from './kinematics';
import { carrierNeck, mix, partRadius, scales } from './geometry';
import type { Device } from './project';

export { toolLength };
export const jawAngle = Math.PI / 6;
export const jawHalfDepth = 0.082;
export const padTop = -0.004;
export const padBottom = 0.026;

// A parallel gripper is a rigid tool bolted to a scalable arm. Keep its contact faces in metres.
export function toolMount(d: Device, joints: number[]) {
  const scale = scales(d);
  const basis = new Matrix4()
    .makeScale(...scale)
    .multiply(forward(joints))
    .setPosition(0, 0, 0);
  const y = new Vector3().setFromMatrixColumn(basis, 1);
  const axisLength = y.length();
  y.normalize();
  const x = new Vector3().setFromMatrixColumn(basis, 0);
  x.addScaledVector(y, -x.dot(y)).normalize();
  const rigid = new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y));
  return {
    matrix: basis.invert().multiply(rigid).setPosition(0, toolLength, 0),
    back: (0.067 - toolLength) * axisLength,
    maxOpening: Math.min(0.178, 0.18 * Math.min(scale[0], scale[2])),
  };
}
export function jawPosition(carrier: boolean, aperture: number, maxOpening: number) {
  return mix(carrier ? carrierNeck : partRadius, maxOpening, aperture) / Math.cos(jawAngle);
}
