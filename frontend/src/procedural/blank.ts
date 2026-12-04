import * as T from 'three';
import { partHalfHeight as h, partRadius as r } from '../../../simulation-core/geometry';
import { blankThickness, ringBore, ringOD } from '../../../simulation-core/spacers';

export const spacerSteel = new T.MeshStandardMaterial({ color: '#c7cdd0', metalness: 0.67, roughness: 0.34 });
export function spacerGeometry() {
  const outer = ringOD / 2,
    inner = ringBore / 2,
    h = blankThickness / 2,
    edge = 0.00025;
  return new T.LatheGeometry(
    [
      [inner + edge, -h],
      [outer - edge, -h],
      [outer, -h + edge],
      [outer, h - edge],
      [outer - edge, h],
      [inner + edge, h],
      [inner, h - edge],
      [inner, -h + edge],
      [inner + edge, -h],
    ].map(([r, y]) => new T.Vector2(r, y)),
    64,
  );
}

export const blankSteel = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.68 });
export function blankGeometry(front = false, bored = false) {
  const bore = bored ? 0.041 : 0.033;
  const mouth = bore + 0.001;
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
          [mouth, h - 0.008],
        ]
      : [[mouth, h]]),
    [bore, h - (front ? 0.009 : 0.001)],
    [bore, -h + mouth - bore],
    [mouth, -h],
  ];
  const geometry = new T.LatheGeometry(
    section.map(([x, y]) => new T.Vector2(x, y)),
    64,
  );
  // The witness mark stays on the upper face. The machined surfaces expose clean steel.
  const colors: number[] = [];
  for (let i = 0; i <= 64; i++)
    for (const [radius, y] of section) {
      const index = y > h - 0.012 && radius > 0.072 && i >= 7 && i <= 9;
      const cut = (front && y > 0 && radius <= 0.073) || (bored && radius <= mouth);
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
