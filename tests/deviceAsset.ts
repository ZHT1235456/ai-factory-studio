import { buildAsset } from '../frontend/src/procedural';
import type { Device } from '../simulation-core/project';

// Only the lettering on the nameplates uses canvas. Geometry and transforms are the desktop assets.
export function deviceAsset(d: Device) {
  if (typeof document !== 'undefined') return buildAsset(d);
  const ctx = { fillRect() {}, fillText() {} };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ getContext: () => ctx }) },
  });
  try {
    return buildAsset(d);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
  }
}
