import * as T from 'three';
import { scales } from '../../../simulation-core/geometry';
import type { Device, Point } from '../../../simulation-core/project';
import { bar, box, cyl, group, ink, mesh, paint, silver, steel } from './primitives';

// Forward is +X, right is +Z. Viewed from above the barrel axes form an X.
const mounts = [
  { name: 'frontLeftWheel', x: 0.47, side: -1 },
  { name: 'frontRightWheel', x: 0.47, side: 1 },
  { name: 'rearLeftWheel', x: -0.47, side: -1 },
  { name: 'rearRightWheel', x: -0.47, side: 1 },
] as const;
const radius = 0.169,
  pitchRadius = 0.134,
  count = 8;
const flangeOffset = 0.08;
const halfPitch = Math.PI / count + 0.018;
const tread = paint('#505657', 0.08, 0.8);

// The roller is a surface of revolution tangent to the wheel's rolling cylinder.
// At angle a on that cylinder, these are its axial and radial coordinates on a 45° spindle.
function axial(a: number) {
  return (radius * Math.sin(a) + pitchRadius * Math.tan(a)) * Math.SQRT1_2;
}
function barrel() {
  const profile = [new T.Vector2(0, -axial(halfPitch))];
  for (let i = 0; i <= 16; i++) {
    const a = halfPitch * (i / 8 - 1);
    const r = (radius - pitchRadius / Math.cos(a)) * Math.sqrt(1 - 0.5 * Math.sin(a) ** 2);
    profile.push(new T.Vector2(r, axial(a)));
  }
  profile.push(new T.Vector2(0, axial(halfPitch)));
  return new T.LatheGeometry(profile, 24);
}

// Each end plate carries eight bearing seats, one for the outer end of each inclined pin.
function endPlate() {
  const outline = new T.Shape();
  const seat = Math.hypot(pitchRadius, flangeOffset);
  const rootX = 0.088 * Math.cos(Math.PI / count),
    rootY = 0.088 * Math.sin(Math.PI / count);
  for (let i = 0; i < count; i++) {
    const angle = (2 * Math.PI * i) / count;
    const point = (radial: number, lateral: number): [number, number] => [
      radial * Math.cos(angle) - lateral * Math.sin(angle),
      radial * Math.sin(angle) + lateral * Math.cos(angle),
    ];
    if (i === 0) outline.moveTo(...point(rootX, -rootY));
    outline.quadraticCurveTo(...point(0.088, -0.023), ...point(0.104, -0.018));
    outline.lineTo(...point(seat, -0.009));
    outline.quadraticCurveTo(...point(seat + 0.016, 0), ...point(seat, 0.009));
    outline.lineTo(...point(0.104, 0.018));
    outline.quadraticCurveTo(...point(0.088, 0.023), ...point(rootX, rootY));
    const relief = new T.Path();
    relief.absarc(...point(0.068, 0), 0.009, 0, 2 * Math.PI, true);
    outline.holes.push(relief);
  }
  outline.closePath();
  const bore = new T.Path();
  bore.absarc(0, 0, 0.037, 0, 2 * Math.PI, true);
  outline.holes.push(bore);
  return new T.ExtrudeGeometry(outline, { depth: 0.008, bevelEnabled: false, curveSegments: 6 }).translate(
    0,
    0,
    -0.004,
  );
}

export function mecanumWheels(chassis: T.Group, d: Device) {
  const [sx, sy, sz] = scales(d),
    size = Math.min(sx, sy, sz);
  const y = (radius * size) / sy,
    inset = (0.088 * size) / sz;
  const geometry = barrel(),
    up = new T.Vector3(0, 1, 0);
  const plate = endPlate(),
    pinEnd = flangeOffset * Math.SQRT2;
  for (const { name, x, side } of mounts) {
    const z = side * (0.45 - inset),
      hand = Math.sign(x) * side;
    // The axle bracket stays with the chassis while the hub and roller assembly turn.
    const uprightZ = z - side * inset;
    box(chassis, ink, x, (0.39 + y) / 2, uprightZ, (0.099 * size) / sx, 0.39 - y, (0.035 * size) / sz);
    const bearing = group(chassis, name + 'Mount', x, y, z);
    bearing.scale.set(size / sx, size / sy, size / sz);
    cyl(bearing, silver, 0, 0, -side * 0.067, 0.07, 0.063, 'z');
    const wheel = group(bearing, name);
    cyl(wheel, ink, 0, 0, 0, 0.12, 0.16, 'z');
    for (const face of [-1, 1]) {
      const cheek = mesh(wheel, plate, silver, 0, 0, face * flangeOffset);
      cheek.rotation.z = Math.atan2(pitchRadius, face * hand * flangeOffset);
    }
    cyl(wheel, steel, 0, 0, side * 0.082, 0.081, 0.009, 'z');
    box(wheel, ink, 0.019, 0, side * 0.087, 0.019, 0.006, 0.001);
    for (let i = 0; i < 4; i++) {
      const angle = ((i + 0.5) * Math.PI) / 2;
      cyl(
        wheel,
        ink,
        0.048 * Math.cos(angle),
        0.048 * Math.sin(angle),
        side * 0.085,
        0.013,
        0.004,
        'z',
        true,
      );
    }
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count,
        sin = Math.sin(a),
        cos = Math.cos(a);
      const center = new T.Vector3(pitchRadius * sin, pitchRadius * cos, 0);
      const axis = new T.Vector3(cos * Math.SQRT1_2, -sin * Math.SQRT1_2, hand * Math.SQRT1_2);
      const roller = mesh(wheel, geometry, tread, center.x, center.y, 0);
      roller.quaternion.setFromUnitVectors(up, axis);
      const lo = center.clone().addScaledVector(axis, -pinEnd),
        hi = center.clone().addScaledVector(axis, pinEnd);
      bar(wheel, steel, lo.toArray(), hi.toArray(), 0.016);
    }
  }
}

export function bindMecanum(model: T.Object3D, d: Device) {
  const wheels = mounts.map(({ name, x, side }) => ({
    hub: model.getObjectByName(name)!,
    hand: Math.sign(x) * side,
  }));
  const yaw = T.MathUtils.degToRad(d.yaw),
    cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const rollingRadius = radius * Math.min(...scales(d));
  // Heading stays fixed on the route, so the integral of each wheel's speed depends only on displacement.
  // Absolute angles reproduce the same pose when pausing, seeking, or rendering a dataset frame.
  return ([x, z]: Point) => {
    const dx = x - d.x,
      dz = z - d.z;
    const forward = cos * dx - sin * dz,
      right = sin * dx + cos * dz;
    for (const { hub, hand } of wheels) hub.rotation.z = (-forward + hand * right) / rollingRadius;
  };
}
