import * as T from 'three';
export const limits = [
  [-165, 165],
  [-75, 85],
  [-115, 105],
  [-170, 170],
  [-100, 100],
  [-175, 175],
];
export const axes = ['y', 'z', 'z', 'y', 'z', 'y'] as const;
export const shifts = [
  [0, 0.27, 0],
  [0, 0.28, 0],
  [0, 0.71, 0],
  [0, 0.57, 0],
  [0, 0.13, 0],
  [0, 0.15, 0],
];
export const home = [0, -25, 62, 0, -48, 0];
export const toolLength = 0.28;
export function forward(q: number[], origins?: T.Vector3[]) {
  const m = new T.Matrix4();
  for (let i = 0; i < 6; i++) {
    m.multiply(new T.Matrix4().makeTranslation(...(shifts[i] as [number, number, number])));
    if (origins) origins.push(new T.Vector3().setFromMatrixPosition(m));
    const a = new T.Vector3();
    a[axes[i]] = 1;
    m.multiply(new T.Matrix4().makeRotationAxis(a, T.MathUtils.degToRad(q[i])));
  }
  return m.multiply(new T.Matrix4().makeTranslation(0, toolLength, 0));
}
/** Damped least squares in task space. Joint coordinates are in degrees. */
export function inverse(target: T.Vector3, start: number[], travel = 180, orientation?: T.Quaternion) {
  const clamp = (x: number, i: number) =>
    T.MathUtils.clamp(x, Math.max(-travel, limits[i][0]), Math.min(travel, limits[i][1]));
  let q = start.map(clamp);
  const residual = (angles: number[]) => {
    const m = forward(angles),
      v = target.clone().sub(new T.Vector3().setFromMatrixPosition(m)).toArray();
    if (orientation) {
      const r = orientation
        .clone()
        .multiply(new T.Quaternion().setFromRotationMatrix(m).invert())
        .normalize();
      const k = r.w < 0 ? -1 : 1,
        angle = 2 * Math.acos(T.MathUtils.clamp(r.w * k, -1, 1));
      const scale = (angle * 0.27) / Math.max(1e-8, Math.hypot(r.x, r.y, r.z));
      v.push(r.x * k * scale, r.y * k * scale, r.z * k * scale);
    }
    return v;
  };
  for (let iter = 0; iter < 100; iter++) {
    const e = residual(q),
      error = Math.hypot(...e);
    if (error < 0.0002) break;
    const j = q.map((_, i) => {
      const v = q.slice();
      v[i] += 0.04;
      return residual(v).map((r, k) => (e[k] - r) / 0.04);
    });
    const a = e.map((v, row) => [
      ...e.map((_, col) => j.reduce((s, axis) => s + axis[row] * axis[col], row === col ? 0.0000009 : 0)),
      v,
    ]);
    for (let i = 0; i < e.length; i++) {
      const diag = a[i][i];
      for (let k = i; k <= e.length; k++) a[i][k] /= diag;
      for (let row = 0; row < e.length; row++) {
        if (row === i) continue;
        const f = a[row][i];
        for (let k = i; k <= e.length; k++) a[row][k] -= f * a[i][k];
      }
    }
    const step = j.map((axis) => axis.reduce((s, v, k) => s + v * a[k][e.length], 0));
    let improved = false;
    for (const factor of [1, 0.5, 0.25, 0.08]) {
      const trial = q.map((v, i) => clamp(v + T.MathUtils.clamp(step[i], -12, 12) * factor, i));
      if (Math.hypot(...residual(trial)) < error) {
        q = trial;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  return { joints: q, error: new T.Vector3().setFromMatrixPosition(forward(q)).distanceTo(target) };
}
export function interpolate(a: number[], b: number[], f: number) {
  const t = T.MathUtils.smootherstep(f, 0, 1);
  return a.map((v, i) => v + (b[i] - v) * t);
}
