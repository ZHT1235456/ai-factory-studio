import * as T from 'three';
import { partHalfHeight as h, partRadius as r } from '../../../simulation-core/geometry';

export const blankSteel = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.68 });
export function blankGeometry(front = false, back = false) {
  const mouth = back ? 0.046 : 0.034;
  const section = [
    [mouth, -h],
    [r - 0.009, -h],
    [r, -h + 0.009],
    [r, h - 0.009],
    [r - 0.009, h],
    ...(front
      ? [
          [0.073, h],
          [0.073, h - 0.008],
          [0.034, h - 0.008],
        ]
      : [[0.034, h]]),
    [0.033, h - (front ? 0.009 : 0.001)],
    [0.033, -h + mouth - 0.033],
    [mouth, -h],
  ];
  const geometry = new T.LatheGeometry(
    section.map(([x, y]) => new T.Vector2(x, y)),
    64,
  );
  // A narrow face index stays on side A through the turn. The machined surfaces expose clean steel.
  const colors: number[] = [];
  for (let i = 0; i <= 64; i++)
    for (const [radius, y] of section) {
      const index = y > h - 0.012 && radius > 0.072 && i >= 7 && i <= 9;
      const cut = (front && y > 0 && radius <= 0.073) || (back && y < 0 && radius <= mouth);
      const color = index
        ? [0.2, 0.28, 0.31]
        : cut
          ? [0.78, 0.88, 0.93]
          : y < -h + 0.016
            ? [0.5, 0.38, 0.22]
            : [0.72, 0.68, 0.52];
      colors.push(...color);
    }
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  return geometry;
}
