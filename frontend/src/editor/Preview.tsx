import { useEffect, useRef } from 'react';
import * as T from 'three';
import { buildAsset } from '../procedural';
import { releaseGeometry } from '../procedural/primitives';
import type { Device } from '../../../simulation-core/project';
let renderer: T.WebGLRenderer | undefined;
export function Preview({ d }: { d: Device }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      if (!renderer) {
        renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setSize(220, 148);
        renderer.setClearColor(0, 0);
      }
      const sc = new T.Scene(),
        o = buildAsset(d);
      sc.add(o);
      sc.add(new T.HemisphereLight(0xf0f4f2, 0x69737c, 2.0));
      const light = new T.DirectionalLight(0xffe1bb, 3);
      light.position.set(-3, 5, 4);
      sc.add(light);
      const b = new T.Box3().setFromObject(o),
        center = b.getCenter(new T.Vector3()),
        len = b.getSize(new T.Vector3()).length();
      const cam = new T.OrthographicCamera(-len * 0.62, len * 0.62, len * 0.42, -len * 0.42, 0.01, 1500);
      cam.position.copy(center).add(new T.Vector3(1, 0.7, 1.45).normalize().multiplyScalar(len * 2));
      cam.lookAt(center);
      renderer.render(sc, cam);
      ref.current.getContext('2d')!.clearRect(0, 0, 220, 148);
      ref.current.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
      releaseGeometry(o);
    } catch {
      /* A lost auxiliary context does not affect the editing viewport. */
    }
  }, [JSON.stringify(d)]);
  return <canvas ref={ref} width={220} height={148} aria-label={d.name + ' 三维预览'} />;
}
