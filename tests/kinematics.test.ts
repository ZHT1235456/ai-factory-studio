import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { forward, inverse, interpolate, limits } from '../frontend/src/procedural/robot';
test('inverse kinematics recovers a reachable tool center within 15 mm', () => {
  const q = [32, -25, 54, 5, -29, 20],
    goal = new Vector3().setFromMatrixPosition(forward(q));
  const solved = inverse(goal, [20, -21, 40, 5, -26, 15]);
  assert.ok(solved.error < 0.015, String(solved.error));
  solved.joints.forEach((n, i) => assert.ok(n >= limits[i][0] && n <= limits[i][1]));
});
test('joint interpolation has bounded start and end', () => {
  const a = [0, 5, 1, 3, 8, 7],
    b = [12, 50, 6, 7, 18, 2];
  assert.deepEqual(interpolate(a, b, -0.2), a);
  assert.deepEqual(interpolate(a, b, 1.5), b);
});
