import * as T from 'three';
import { partHalfHeight as h, partRadius as r } from '../../../simulation-core/geometry';

export const blankSteel = new T.MeshStandardMaterial({ color: '#d6d6bb', roughness: 0.29, metalness: 0.72 });
export function blankGeometry() {
  const section = [
    [0.039, -h],
    [r - 0.009, -h],
    [r, -h + 0.009],
    [r, h - 0.009],
    [r - 0.009, h],
    [0.039, h],
    [0.033, h - 0.008],
    [0.033, -h + 0.008],
    [0.039, -h],
  ];
  return new T.LatheGeometry(
    section.map(([x, y]) => new T.Vector2(x, y)),
    64,
  );
}
