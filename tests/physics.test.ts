import assert from 'node:assert/strict';
import test from 'node:test';
import { demo } from '../simulation-core/project';
import { spatialWorld } from '../frontend/src/renderer/physics';
test('Rapier reports intersecting equipment and rests a falling part on the enclosure', async () => {
  const p = demo(),
    a = p.devices.find((d) => d.id === 'CNC-01')!,
    b = p.devices.find((d) => d.id === 'CNC-02')!;
  b.x = a.x;
  b.z = a.z;
  const spatial = await spatialWorld(p);
  try {
    const hits = spatial.collisions();
    assert.ok(hits.includes(a.id) && hits.includes(b.id));
    const body = spatial.drop(a),
      initial = body.translation().y;
    for (let i = 0; i < 180; i++) spatial.world.step();
    const y = body.translation().y;
    assert.ok(initial > y + 0.5);
    assert.ok(Math.abs(y - (a.height * 0.99 + 0.12)) < 0.04, String(y));
  } finally {
    spatial.free();
  }
});
