import { envelopes } from '../../../simulation-core/geometry';
import type { Device, Project } from '../../../simulation-core/project';
import type { Snapshot } from '../../../simulation-core/engine';
import RAPIER from '@dimforge/rapier3d-compat';
const ready = RAPIER.init();
export async function spatialWorld(p: Project) {
  await ready;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(RAPIER.ColliderDesc.cuboid(510, 0.1, 510).setTranslation(0, -0.1, 0));
  const bodies = new Map<string, { d: Device; body: RAPIER.RigidBody }>();
  const colliders = new Map<RAPIER.Collider, string>();
  for (const d of p.devices) {
    const bounds = envelopes(d);
    if (!bounds.length) continue;
    const desc =
      d.kind === 'agv' ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed();
    const body = world.createRigidBody(desc.setTranslation(d.x, 0, d.z));
    for (const b of bounds) {
      const half = (b.top - b.base) / 2;
      const col = world.createCollider(
        RAPIER.ColliderDesc.cuboid(
          Math.max(0.006, b.hx - 0.013),
          Math.max(0.003, half - 0.003),
          Math.max(0.006, b.hz - 0.013),
        )
          .setTranslation(b.x - d.x, b.base + half, b.z - d.z)
          .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) })
          .setMass(d.mass / bounds.length)
          .setFriction(d.friction),
        body,
      );
      colliders.set(col, d.id);
    }
    bodies.set(d.id, { d, body });
  }
  world.step();
  const ids = new Map([...colliders].map(([c, id]) => [c.handle, id]));
  const collisions = () => {
    const hit = new Set<string>();
    for (const [col, id] of colliders) {
      world.intersectionsWithShape(
        col.translation(),
        col.rotation(),
        col.shape,
        (other) => {
          const n = ids.get(other.handle);
          if (n && n !== id) {
            hit.add(id);
            hit.add(n);
          }
          return true;
        },
        undefined,
        undefined,
        col,
      );
    }
    return [...hit].sort();
  };
  const drop = (d: Device) => {
    const b = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(d.x, d.height * d.scale + 1, d.z),
    );
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.14, 0.12, 0.14).setMass(2).setFriction(d.friction), b);
    return b;
  };
  return {
    world,
    collisions,
    drop,
    update(s: Snapshot) {
      for (const [id, b] of bodies) {
        const pos = s.units[id]?.position;
        if (b.d.kind === 'agv' && pos) b.body.setNextKinematicTranslation({ x: pos[0], y: 0, z: pos[1] });
      }
    },
    free() {
      world.free();
    },
  };
}
