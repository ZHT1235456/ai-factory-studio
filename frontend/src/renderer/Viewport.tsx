import { snapInput } from '../../../simulation-core/ports';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as T from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { buildAsset } from '../procedural';
import { releaseGeometry } from '../procedural/primitives';
import { bindMotion, workpieceLayer } from '../procedural/motion';
import { sceneState, trayInstanceLabel, type SceneState } from '../../../simulation-core/sceneState';
import { edgeKey } from '../../../simulation-core/layout';
import { support } from '../../../simulation-core/geometry';
import { floor, contact, lighting } from './floor';
import { useStudio, get, set, pick, add, change, notify, send } from '../editor/store';
import { productive, specs, transportLinks, type Device, type Kind } from '../../../simulation-core/project';
import type { spatialWorld } from './physics';
type Physics = Awaited<ReturnType<typeof spatialWorld>>;
let screenPoint: ((x: number, y: number) => T.Vector3 | null) | undefined;
let captureScene: (() => unknown) | undefined;
export const capture = () => {
  if (!captureScene) throw Error('三维视口尚未就绪');
  return captureScene();
};
const motions = new Map<string, T.Group>();
let clockReceived = performance.now(),
  viewTime = 0;
let displayed: SceneState | undefined;
let draggingDevice: string | undefined;
const selMat = new T.LineBasicMaterial({
  color: '#ffc070',
  depthTest: false,
  transparent: true,
  opacity: 0.88,
});
function corners(d: Device) {
  const x = d.width * d.scale * 0.52,
    z = d.depth * d.scale * 0.55,
    y = 0.04,
    l = Math.min(x, z) * 0.45,
    points: number[] = [];
  for (const a of [-1, 1])
    for (const b of [-1, 1])
      points.push(
        a * (x - l),
        y,
        b * z,
        a * x,
        y,
        b * z,
        a * x,
        y,
        b * z,
        a * x,
        y,
        b * (z - l),
        a * x,
        y,
        b * z,
        a * x,
        y + 0.18,
        b * z,
      );
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  return new T.LineSegments(geo, selMat);
}
function Asset({ d }: { d: Device }) {
  const root = useRef<T.Group>(null);
  const signature = JSON.stringify(d);
  const model = useMemo(() => buildAsset(d), [signature]);
  useEffect(() => () => releaseGeometry(model), [model]);
  const selected = useStudio((s) => s.selected.includes(d.id)),
    cut = useStudio((s) => s.cut),
    quality = useStudio((s) => s.quality);
  const detail = useMemo(() => {
    const list: { object: T.Mesh; radius: number }[] = [];
    model.traverse((o) => {
      if (o instanceof T.Mesh && !(o instanceof T.InstancedMesh)) {
        o.geometry.computeBoundingSphere();
        list.push({
          object: o,
          radius: (o.geometry.boundingSphere?.radius ?? 1) * Math.max(o.scale.x, o.scale.y, o.scale.z),
        });
      }
    });
    return list;
  }, [model]);
  useEffect(() => {
    if (!cut || !selected) return;
    const plane = new T.Plane(
      new T.Vector3(Math.cos((d.yaw * Math.PI) / 180), 0, -Math.sin((d.yaw * Math.PI) / 180)),
      0,
    );
    plane.constant = -plane.normal.dot(new T.Vector3(d.x, 0, d.z));
    const previous = new Map<T.Mesh, T.Material>(),
      materials = new Map<T.Material, T.Material>();
    model.traverse((o) => {
      if (!(o instanceof T.Mesh) || Array.isArray(o.material)) return;
      const original: T.Material = o.material;
      let next = materials.get(original);
      if (!next) {
        next = original.clone();
        next.clippingPlanes = [plane];
        next.clipShadows = true;
        next.side = T.DoubleSide;
        materials.set(original, next);
      }
      previous.set(o, original);
      o.material = next;
    });
    return () => {
      for (const [o, m] of previous) o.material = m;
      for (const m of materials.values()) m.dispose();
    };
  }, [cut, selected, model, d.x, d.z, d.yaw]);
  const outline = useMemo(() => corners(d), [signature]);
  const animate = useMemo(() => bindMotion(model, d), [model, d]);
  useEffect(() => {
    if (!root.current) return;
    motions.set(d.id, root.current);
    return () => {
      motions.delete(d.id);
    };
  }, [d.id]);
  useFrame(({ camera }) => {
    if (!root.current) return;
    const p = displayed?.stations[d.id];
    if (p) {
      animate(p);
      if (d.kind === 'agv' && draggingDevice !== d.id)
        root.current.position.set(p.position[0], 0, p.position[1]);
    }
    const distance =
      camera.position.distanceTo(root.current.position) /
      (camera instanceof T.OrthographicCamera ? camera.zoom : 1);
    const threshold = quality === '高' ? 0 : distance * (quality === '低' ? 0.0021 : 0.00055);
    for (const entry of detail) entry.object.visible = entry.radius >= threshold;
  });
  return (
    <group
      ref={root}
      name={d.id}
      userData={{ device: d.id }}
      position={[d.x, 0, d.z]}
      rotation={[0, (d.yaw * Math.PI) / 180, 0]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 4) return;
        e.stopPropagation();
        pick(d.id, e.shiftKey || e.ctrlKey);
      }}
    >
      <primitive object={model} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]}>
        <planeGeometry args={[d.width * d.scale * 1.65, d.depth * d.scale * 1.8]} />
        <meshBasicMaterial transparent color="#161b1c" opacity={0.48} depthWrite={false} map={contact()} />
      </mesh>
      {selected && <primitive object={outline} />}
    </group>
  );
}
function Scene() {
  const { gl, scene, size, invalidate, set: threeSet, camera } = useThree();
  const p = useStudio((s) => s.p),
    profile = useStudio((s) => s.quality),
    cameraMode = useStudio((s) => s.camera),
    focus = useStudio((s) => s.focus),
    tool = useStudio((s) => s.tool),
    selected = useStudio((s) => s.selected),
    grid = useStudio((s) => s.grid),
    paths = useStudio((s) => s.showPaths),
    branches = useStudio((s) => s.branches),
    mode = useStudio((s) => s.mode);
  const physical = useStudio((s) => s.layout);
  const projectSession = useStudio((s) => s.projectSession);
  const work = useMemo(workpieceLayer, []);
  useEffect(() => () => work.dispose(), [work]);
  useFrame(() => {
    const s = get();
    if (!s.sim || !s.layout) {
      displayed = undefined;
      return;
    }
    const alpha = s.upcoming
      ? Math.min(1, s.fraction + (s.playing ? ((performance.now() - clockReceived) * s.speed) / 1000 : 0))
      : 0;
    viewTime = s.sim.t + alpha;
    displayed = sceneState(s.p, s.layout, s.upcoming ?? s.sim, s.sim, alpha);
    work.update(displayed.parts, displayed.trays);
  }, -2);
  const keys = useRef(new Set<string>());
  useEffect(() => {
    let lastDraw = 0;
    return useStudio.subscribe((next, old) => {
      const now = performance.now();
      if (next.sim !== old.sim) clockReceived = now;
      // The worker and the open form keep their full update rate while the dimmed scene samples at 2 Hz.
      if (
        next.playing && next.dialog && next.dialog === old.dialog &&
        next.sim !== old.sim && now - lastDraw < 500
      ) return;
      lastDraw = now;
      invalidate();
    });
  }, [invalidate]);
  useEffect(() => {
    const redraw = () => invalidate();
    window.addEventListener('keydown', redraw);
    window.addEventListener('factory-drop', redraw);
    return () => {
      window.removeEventListener('keydown', redraw);
      window.removeEventListener('factory-drop', redraw);
    };
  }, [invalidate]);
  useFrame(() => {
    const { dialog, playing } = get();
    if (!dialog && (playing || keys.current.size || loose.current.some((o) => !o.b.isSleeping()))) invalidate();
  });
  useEffect(() => {
    gl.localClippingEnabled = true;
    if (cameraMode !== '第一人称') return;
    const down = (e: KeyboardEvent) => {
      if (
        get().dialog ||
        (e.target as HTMLElement)?.closest('input,textarea,select') ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      if (
        ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())
      ) {
        keys.current.add(e.key.toLowerCase());
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const blur = () => keys.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      keys.current.clear();
    };
  }, [gl, cameraMode]);
  useFrame((_, dt) => {
    if (cameraMode !== '第一人称' || !orbit.current || !keys.current.size) return;
    const k = keys.current,
      forward = camera.getWorldDirection(new T.Vector3());
    forward.y = 0;
    forward.normalize();
    const right = forward.clone().cross(new T.Vector3(0, 1, 0));
    const step = forward
      .multiplyScalar(Number(k.has('w') || k.has('arrowup')) - Number(k.has('s') || k.has('arrowdown')))
      .addScaledVector(
        right,
        Number(k.has('d') || k.has('arrowright')) - Number(k.has('a') || k.has('arrowleft')),
      )
      .normalize()
      .multiplyScalar(Math.min(0.06, dt) * 3);
    camera.position.add(step);
    orbit.current.target.add(step);
  });
  const platform = useMemo(() => floor(p, physical?.routes), [p.devices, physical]),
    orbit = useRef<OrbitControls | null>(null),
    gizmo = useRef<TransformControls | null>(null),
    phys = useRef<Physics | null>(null),
    loose = useRef<{ b: ReturnType<Physics['drop']>; m: T.Mesh }[]>([]);
  useEffect(() => () => platform.userData.disposeFloor(), [platform]);
  const markers = useMemo(() => {
    const lines = new T.Group();
    if (!paths) return lines;
    for (const d of p.devices.filter((d) => productive(d) && d.kind !== 'robot' && d.kind !== 'agv')) {
      for (const output of [false, true]) {
        if ((output && d.kind === 'sink') || (!output && d.kind === 'source')) continue;
        if (d.robotTended) continue;
        const stop = physical?.workStops[d.id];
        const fraction = output ? (stop?.outlet ?? 1) : (stop?.inlet ?? 0);
        const endpoint = new T.Vector3(...support(d, fraction)),
          inner = new T.Vector3(...support(d, fraction + (output ? -0.03 : 0.03)));
        const dir = output ? endpoint.clone().sub(inner) : inner.sub(endpoint);
        dir.y = 0;
        dir.normalize();
        endpoint.y += 0.13;
        if (!output) endpoint.addScaledVector(dir, -0.37);
        const arrow = new T.ArrowHelper(dir, endpoint, 0.36, output ? 0xe6a065 : 0x70d8c4, 0.12, 0.09);
        lines.add(arrow);
      }
    }
    for (const [a, b] of transportLinks(p)) {
      const x = p.devices.find((d) => d.id === a)!,
        y = p.devices.find((d) => d.id === b)!;
      const joint = physical?.edges[edgeKey(a, b)];
      const bad = physical?.issues.some((issue) => issue.devices.includes(a) && issue.devices.includes(b));
      const from = new T.Vector3(...(joint?.exit ?? support(x, physical?.workStops[a]?.outlet ?? 1))),
        to = new T.Vector3(...(joint?.entry ?? support(y, physical?.workStops[b]?.inlet ?? 0)));
      if (x.kind === 'robot') from.set(x.x, 0.55 * x.scale, x.z);
      if (y.kind === 'robot') to.set(y.x, 0.55 * y.scale, y.z);
      for (const [device, position, color] of [
        [a, from, '#e69c48'],
        [b, to, '#62cfc3'],
      ] as const) {
        const mark = new T.Mesh(
          new T.SphereGeometry(0.071, 10, 8),
          new T.MeshBasicMaterial({ color: bad ? '#ef715b' : color, depthTest: false }),
        );
        mark.position.copy(position);
        mark.userData.device = device;
        mark.renderOrder = 5;
        lines.add(mark);
      }
      const l = new T.Line(
        new T.BufferGeometry().setFromPoints([from, to]),
        new T.LineDashedMaterial({
          color: bad ? '#ef715b' : '#65c7c4',
          dashSize: 0.23,
          gapSize: 0.12,
          depthTest: false,
          transparent: true,
          opacity: 0.72,
        }),
      );
      l.computeLineDistances();
      lines.add(l);
    }
    return lines;
  }, [paths, p.devices, p.links, p.circuits, physical]);
  useEffect(
    () => () => {
      markers.traverse((o) => {
        if (o instanceof T.Line || o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
    },
    [markers],
  );
  const forecast = useMemo(() => {
    const overlay = new T.Group(),
      last = branches.at(-1);
    if (!last || mode === '仿真') return overlay;
    const cart = p.devices.find((d) => d.kind === 'agv');
    if (cart) {
      const points = last.pred.map((o) => new T.Vector3(o[19], 0.18, o[20]));
      overlay.add(
        new T.Line(
          new T.BufferGeometry().setFromPoints(points),
          new T.LineBasicMaterial({ color: '#63e1d3', depthTest: false }),
        ),
      );
      const height = cart.height * cart.scale;
      points.forEach((point, i) => {
        const body = new T.Mesh(
          new T.BoxGeometry(cart.width * cart.scale, height, cart.depth * cart.scale),
          new T.MeshBasicMaterial({
            color: '#6cddce',
            wireframe: true,
            transparent: true,
            opacity: 0.35 + i * 0.07,
          }),
        );
        body.position.set(point.x, height / 2, point.z);
        body.rotation.y = T.MathUtils.degToRad(cart.yaw);
        overlay.add(body);
      });
    }
    const features = ['source', 'conveyor', 'cnc', 'robot', 'inspection', 'agv', 'warehouse'];
    const final = last.pred.at(-1)!;
    for (const d of p.devices) {
      const idx = features.indexOf(d.kind);
      if (idx < 0) continue;
      const capacity = p.devices.filter((x) => x.kind === d.kind).reduce((s, x) => s + x.capacity, 0);
      const congestion = T.MathUtils.clamp(final[idx + 1] / Math.max(1, capacity), 0, 1);
      const mark = new T.Mesh(
        new T.PlaneGeometry(d.width * d.scale * 1.8, d.depth * d.scale * 1.8),
        new T.MeshBasicMaterial({
          color: new T.Color('#5bccc3').lerp(new T.Color('#fe7640'), congestion),
          map: contact(),
          transparent: true,
          depthWrite: false,
          opacity: 0.6,
        }),
      );
      mark.rotation.set(-Math.PI / 2, T.MathUtils.degToRad(d.yaw), 0, 'YXZ');
      mark.position.set(d.x, 0.035, d.z);
      overlay.add(mark);
    }
    return overlay;
  }, [branches, mode, p.devices]);
  useEffect(
    () => () => {
      forecast.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Line) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
    },
    [forecast],
  );
  useEffect(() => {
    gl.shadowMap.enabled = profile !== '低';
    gl.shadowMap.type = T.PCFSoftShadowMap;
    gl.toneMapping = T.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.13;
    gl.setPixelRatio(Math.min(window.devicePixelRatio, profile === '高' ? 2 : profile === '中' ? 1.5 : 1));
    const rt = lighting(gl);
    scene.environment = rt.texture;
    scene.environmentIntensity = 0.43;
    return () => {
      scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene, profile]);
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height),
      { cx, cz, width, depth } = platform.userData.bounds,
      reach = Math.max(width / 18.8, depth / 12.2),
      span = reach * Math.max(14.3, 24.7 / aspect);
    const cam =
      cameraMode === '透视' || cameraMode === '第一人称'
        ? new T.PerspectiveCamera(39, aspect, 0.08, 350 * reach)
        : new T.OrthographicCamera(
            (-span * aspect) / 2,
            (span * aspect) / 2,
            span / 2,
            -span / 2,
            0.08,
            350 * reach,
          );
    const target = new T.Vector3(cx, 0.55, cz);
    cam.position.copy(
      cameraMode === '俯视'
        ? new T.Vector3(0, 29, -0.63)
        : cameraMode === '第一人称'
          ? new T.Vector3(1.2, 1.65, 4.4)
          : new T.Vector3(10.8, 13.0, 18.4),
    );
    cam.position
      .sub(new T.Vector3(0, 0.55, -0.64))
      .multiplyScalar(cameraMode === '第一人称' ? 1 : reach)
      .add(target);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
    threeSet({ camera: cam });
    const c = new OrbitControls(cam, gl.domElement);
    c.target.copy(target);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minPolarAngle = 0.008;
    c.maxPolarAngle = Math.PI * 0.485;
    c.maxDistance = 90 * reach;
    c.minDistance = 0.45;
    c.minZoom = 0.32;
    c.maxZoom = 10;
    const redraw = () => invalidate();
    c.addEventListener('change', redraw);
    c.update();
    orbit.current = c;
    return () => {
      c.removeEventListener('change', redraw);
      c.dispose();
    };
  }, [cameraMode, size.width, size.height, gl, threeSet, invalidate, projectSession]);
  useEffect(() => {
    if (!focus || !orbit.current) return;
    const d = get().p.devices.find((n) => n.id === get().selected[0]);
    if (!d) return;
    const cart = d.kind === 'agv' ? motions.get(d.id)?.position : undefined;
    const plans = Object.values(get().layout?.plans ?? {}).filter((p) => p.robot === d.id);
    const cell = plans.find((p) => p.task === 'load' && p.cell);
    const target = new T.Vector3(cart?.x ?? d.x, d.height * d.scale * 0.45, cart?.z ?? d.z);
    const cam = orbit.current.object;
    let viewWidth = 0;
    const direction = new T.Vector3(4.5, 3.6, 5.4);
    if (d.sorting && plans.length) {
      const points = plans.flatMap((p) =>
        p.cell ? [p.pick, p.place, p.cell.dock, p.cell.pivot] : [p.pick, p.place],
      );
      const bounds = new T.Box3().setFromPoints(points.map((p) => new T.Vector3(...p)));
      bounds.getCenter(target);
      target.y += 0.35;
      viewWidth = bounds.getSize(new T.Vector3()).length() + 2;
      direction.set(4.7, 6.4, 1.8);
    } else if (cell?.cell) {
      const bounds = new T.Box3().setFromPoints(
        [cell.pick, cell.place, cell.cell.dock, cell.cell.pivot].map((p) => new T.Vector3(...p)),
      );
      bounds.getCenter(target);
      target.y += 0.32;
      viewWidth = bounds.getSize(new T.Vector3()).length() + 1.8;
      const yaw = (get().p.devices.find((station) => station.id === cell.to)!.yaw * Math.PI) / 180;
      direction.set(-2.7, 3.7, 4.1).applyAxisAngle(new T.Vector3(0, 1, 0), yaw);
    }
    if (d.sorting && viewWidth && cam instanceof T.PerspectiveCamera)
      direction.setLength(
        viewWidth / (2 * Math.tan(T.MathUtils.degToRad(cam.fov / 2)) * Math.min(1, cam.aspect)),
      );
    cam.position.copy(target).add(direction);
    if (cam instanceof T.OrthographicCamera) {
      cam.zoom = viewWidth
        ? Math.min(
            (cam.right - cam.left) / viewWidth,
            (cam.top - cam.bottom) / (d.sorting ? viewWidth * 0.8 : 3.3),
          )
        : 2.4;
      cam.updateProjectionMatrix();
    }
    orbit.current.target.copy(target);
    orbit.current.update();
  }, [focus]);
  useEffect(() => {
    if (!['move', 'rotate', 'scale'].includes(tool) || !selected.length) return;
    const obj = motions.get(selected[0]);
    if (!obj) return;
    const t = new TransformControls(camera, gl.domElement);
    t.setMode(tool === 'move' ? 'translate' : tool === 'rotate' ? 'rotate' : 'scale');
    t.showY = tool !== 'move';
    t.showX = t.showZ = tool !== 'rotate';
    t.size = 0.82;
    if (grid) {
      t.setTranslationSnap(0.25);
      t.setRotationSnap(Math.PI / 12);
      t.setScaleSnap(0.1);
    }
    const helper = t.getHelper();
    scene.add(helper);
    t.attach(obj);
    gizmo.current = t;
    let dragStart = obj.position.clone();
    const onDrag = (e: { value?: unknown }) => {
      draggingDevice = e.value ? selected[0] : undefined;
      if (e.value) {
        dragStart = obj.position.clone();
        if (get().playing) send('play');
      }
      if (orbit.current) orbit.current.enabled = !e.value;
      if (e.value) return;
      const s = get(),
        old = s.p.devices.find((d) => d.id === selected[0]);
      if (!old) return;
      const dx = obj.position.x - dragStart.x,
        dz = obj.position.z - dragStart.z,
        yaw = (obj.rotation.y * 180) / Math.PI - old.yaw;
      const factor =
        tool === 'scale'
          ? ([obj.scale.x, obj.scale.y, obj.scale.z].find((v) => Math.abs(v - 1) > 0.005) ?? 1)
          : 1;
      obj.scale.setScalar(1);
      change((project) => {
        for (const d of project.devices.filter((d) => selected.includes(d.id))) {
          d.x += dx;
          d.z += dz;
          d.yaw += yaw;
          d.scale = T.MathUtils.clamp(d.scale * factor, 0.1, 10);
          if (s.ports && tool === 'move') snapInput(project, d, selected);
        }
      });
    };
    const redraw = () => invalidate();
    t.addEventListener('change', redraw);
    t.addEventListener('dragging-changed', onDrag);
    return () => {
      t.removeEventListener('change', redraw);
      t.removeEventListener('dragging-changed', onDrag);
      t.detach();
      scene.remove(helper);
      t.dispose();
      gizmo.current = null;
      draggingDevice = undefined;
      if (orbit.current) orbit.current.enabled = true;
    };
  }, [tool, selected, camera, gl, scene, grid, p]);
  useEffect(() => {
    screenPoint = (x, y) => {
      const b = gl.domElement.getBoundingClientRect(),
        ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2),
        camera,
      );
      return ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), new T.Vector3());
    };
    captureScene = () => {
      const c = gl.domElement,
        prior = scene.overrideMaterial,
        background = scene.background,
        target = gl.getRenderTarget(),
        shadow = gl.shadowMap.enabled;
      gl.setRenderTarget(null);
      gl.render(scene, camera);
      const rgb = c.toDataURL('image/png');
      const depthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
      scene.overrideMaterial = depthMaterial;
      scene.background = new T.Color(0xffffff);
      gl.shadowMap.enabled = false;
      gl.render(scene, camera);
      const depth = c.toDataURL('image/png');
      const assigned: { mesh: T.Mesh; mat: T.Material | T.Material[] }[] = [],
        temp: T.Material[] = [];
      scene.overrideMaterial = null;
      const swaps = (instance: boolean) => {
        scene.traverse((o) => {
          if (!(o instanceof T.Mesh)) return;
          let ancestor: T.Object3D | null = o;
          while (ancestor && !ancestor.userData.device) ancestor = ancestor.parent;
          const id = ancestor?.userData.device;
          const index = id ? p.devices.findIndex((d) => d.id === id) : -1;
          const value = o.userData.tray
            ? instance
              ? trayInstanceLabel(o.userData.tray)
              : Object.keys(specs).indexOf('pallet') + 1
            : o.userData.part
              ? instance
                ? p.devices.length + o.userData.part
                : Object.keys(specs).length + 1
              : index < 0
                ? 0
                : instance
                  ? index + 1
                  : Object.keys(specs).indexOf(p.devices[index].kind) + 1;
          const m = new T.MeshBasicMaterial({
            color: new T.Color().setHex(value, T.SRGBColorSpace),
            toneMapped: false,
          });
          assigned.push({ mesh: o, mat: o.material });
          o.material = m;
          temp.push(m);
        });
        gl.render(scene, camera);
        const png = c.toDataURL('image/png');
        for (const item of assigned) item.mesh.material = item.mat;
        assigned.length = 0;
        return png;
      };
      scene.background = new T.Color(0);
      const helpers: T.Object3D[] = [];
      scene.traverse((o) => {
        if ((o instanceof T.Line || o === gizmo.current?.getHelper()) && o.visible) {
          helpers.push(o);
          o.visible = false;
        }
      });
      const semantic = swaps(false),
        instance = swaps(true);
      for (const obj of helpers) obj.visible = true;
      temp.forEach((m) => m.dispose());
      depthMaterial.dispose();
      scene.overrideMaterial = prior;
      scene.background = background;
      gl.shadowMap.enabled = shadow;
      gl.setRenderTarget(target);
      gl.render(scene, camera);
      const s = get();
      return {
        schema: 1,
        timestamp: s.sim?.t,
        display_time: viewTime,
        random_seed: p.seed,
        width: c.width,
        height: c.height,
        depth_encoding: 'THREE.RGBADepthPacking, nonlinear device depth; see projection matrix',
        camera_world: camera.matrixWorld.toArray(),
        projection: camera.projectionMatrix.toArray(),
        classes: [...Object.keys(specs), 'workpiece'],
        trays: [...(displayed?.trays.values() ?? [])].map((t) => ({ ...t, label: trayInstanceLabel(t.id) })),
        workpieces: [...(displayed?.parts.values() ?? [])].map((x) => ({
          ...x,
          label: p.devices.length + x.id,
        })),
        instances: p.devices.map((d, i) => ({
          label: i + 1,
          id: d.id,
          kind: d.kind,
          world: motions.get(d.id)?.matrixWorld.toArray(),
          joints:
            d.kind === 'robot'
              ? Array.from({ length: 6 }, (_, j) => {
                  const axis = ['y', 'z', 'z', 'y', 'z', 'y'][j] as 'y' | 'z';
                  return (
                    ((motions.get(d.id)?.getObjectByName('joint' + j)?.rotation[axis] ?? 0) * 180) / Math.PI
                  );
                })
              : undefined,
        })),
        project: p,
        observation: s.obs,
        rgb,
        depth,
        semantic,
        instance,
      };
    };
    return () => {
      screenPoint = undefined;
      captureScene = undefined;
    };
  }, [gl, camera, p, scene]);
  useEffect(() => {
    let active = true;
    import('./physics')
      .then((m) => m.spatialWorld(p))
      .then((w) => {
        if (!active) {
          w.free();
          return;
        }
        phys.current = w;
        set({ collisions: w.collisions() });
      })
      .catch((e) => notify('物理引擎 ' + String(e)));
    const drop = () => {
      const world = phys.current,
        d = get().p.devices.find((x) => x.id === get().selected[0]);
      if (world && d) {
        const m = new T.Mesh(
          new T.BoxGeometry(0.28, 0.24, 0.28),
          new T.MeshStandardMaterial({ color: '#e7bd7b' }),
        );
        m.castShadow = true;
        scene.add(m);
        loose.current.push({ b: world.drop(d), m });
      }
    };
    window.addEventListener('factory-drop', drop);
    return () => {
      active = false;
      window.removeEventListener('factory-drop', drop);
      phys.current?.free();
      phys.current = null;
      for (const { m } of loose.current) {
        scene.remove(m);
        m.geometry.dispose();
        (m.material as T.Material).dispose();
      }
      loose.current = [];
    };
  }, [p.devices, scene]);
  const lastPhysics = useRef(-1);
  useFrame((_, dt) => {
    orbit.current?.update();
    const s = get().sim,
      w = phys.current;
    if (w && s && (lastPhysics.current !== s.t || loose.current.length)) {
      w.update(s);
      w.world.timestep = Math.min(0.033, dt);
      w.world.step();
      lastPhysics.current = s.t;
      for (const { b, m } of loose.current) {
        const t = b.translation(),
          r = b.rotation();
        m.position.set(t.x, t.y, t.z);
        m.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }
  });
  return (
    <>
      <color attach="background" args={['#303a40']} />
      <hemisphereLight args={['#dce9f1', '#8f7762', 1.45]} />
      <directionalLight
        castShadow={profile !== '低'}
        position={[-7, 14, 8]}
        intensity={3.2}
        color="#ffecd0"
        shadow-mapSize-width={profile === '高' ? 2048 : 1024}
        shadow-mapSize-height={profile === '高' ? 2048 : 1024}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
        shadow-normalBias={0.018}
      />
      <directionalLight position={[8, 7, -5]} intensity={1.25} color="#bfd8e8" />
      {grid && <gridHelper args={[140, 140, '#4b585f', '#404d54']} position={[0, -0.456, 0]} />}
      <primitive object={platform} />
      <primitive object={markers} />
      <primitive object={work.group} />
      <primitive object={forecast} />
      {p.devices.map((d) => (
        <Asset d={d} key={d.id} />
      ))}
    </>
  );
}
class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="webgl-error">无法初始化 WebGL 2。请检查 Windows 图形驱动后重新打开视口。</div>
    ) : (
      this.props.children
    );
  }
}
export function Viewport() {
  const [fps, setFps] = useState(0);
  const quality = useStudio((s) => s.quality),
    playing = useStudio((s) => s.playing);
  return (
    <div
      className="render-surface"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const k = e.dataTransfer.getData('factory/kind') as Kind,
          point = screenPoint?.(e.clientX, e.clientY);
        if (Object.hasOwn(specs, k) && point) {
          const snap = (n: number) => (get().grid ? Math.round(n * 4) / 4 : n);
          add(k, snap(point.x), snap(point.z));
        }
      }}
    >
      <Boundary>
        <Canvas
          frameloop="demand"
          gl={{
            antialias: true,
            alpha: false,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false,
          }}
          shadows
          dpr={quality === '低' ? 1 : [1, 1.5]}
        >
          <Scene />
          <Rate update={setFps} />
        </Canvas>
      </Boundary>
      <span className="fps">{playing && fps > 0 ? fps + ' FPS' : '按需渲染'}</span>
    </div>
  );
}
function Rate({ update }: { update: (n: number) => void }) {
  const time = useRef({ t: 0, n: 0 });
  useFrame((_, dt) => {
    time.current.t += dt;
    time.current.n++;
    if (time.current.t > 1) {
      update(Math.round(time.current.n / time.current.t));
      time.current = { t: 0, n: 0 };
    }
  });
  return null;
}
