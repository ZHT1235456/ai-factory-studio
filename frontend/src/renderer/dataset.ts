/** Headless RGB-D/label capture entry point, excluded from the desktop bundle. */
import * as T from 'three';
import { Factory, WINDOW } from '../../../simulation-core/engine';
import { rng, randomProject, specs, type Device } from '../../../simulation-core/project';
import { buildAsset } from '../procedural';
import { bindMotion, workpieceLayer } from '../procedural/motion';
import { sceneState, trayInstanceLabel } from '../../../simulation-core/sceneState';
import { floor } from './floor';
const canvas = document.getElementById('frame') as HTMLCanvasElement;
const gl = new T.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
gl.setSize(128, 80, false);
gl.outputColorSpace = T.SRGBColorSpace;
const view = new T.OrthographicCamera(-12.2, 12.2, 7.625, -7.625, 0.1, 60);
const scene = new T.Scene();
let factoryFloor: T.Group | undefined;
const hemi = new T.HemisphereLight('#e3eef4', '#9e856b', 1.8),
  sun = new T.DirectionalLight('#ffe8c7', 2.5);
scene.add(hemi, sun);
const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, blending: T.NoBlending });
const modes = ['idle', 'busy', 'blocked', 'fault', 'charging'],
  kinds = Object.keys(specs);
let instance = new T.Group(),
  sim: Factory,
  seed = 0,
  random = 1;
const pieces = workpieceLayer();
scene.add(pieces.group);
let parts: { d: Device; g: T.Group; animate: ReturnType<typeof bindMotion> }[] = [];
let labels: {
  o: T.Mesh;
  original: T.Material | T.Material[];
  semantic: T.Material;
  instance: T.Material;
}[] = [];
const labelCache = new Map<number, T.MeshBasicMaterial>();
function label(n: number) {
  if (!labelCache.has(n))
    labelCache.set(
      n,
      new T.MeshBasicMaterial({
        color: new T.Color().setHex(n, T.SRGBColorSpace),
        toneMapped: false,
        blending: T.NoBlending,
      }),
    );
  return labelCache.get(n)!;
}
function uniform() {
  random = rng(random);
  return random / 4294967296;
}
function reset(value: number) {
  seed = value;
  random = value;
  const p = randomProject(seed);
  sim = new Factory(p);
  if (factoryFloor) {
    scene.remove(factoryFloor);
    factoryFloor.userData.disposeFloor();
  }
  factoryFloor = floor(p, sim.layout.routes);
  scene.add(factoryFloor);
  scene.remove(instance);
  instance = new T.Group();
  scene.add(instance);
  parts = p.devices.map((d) => {
    const g = new T.Group(),
      asset = buildAsset(d);
    g.add(asset);
    g.position.set(d.x, 0, d.z);
    g.rotation.y = (d.yaw * Math.PI) / 180;
    g.userData.id = d.id;
    instance.add(g);
    return { d, g, animate: bindMotion(asset, d) };
  });
  pieces.update(new Map());
  labels = [];
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    let a: T.Object3D | null = o;
    while (a && !a.userData.id) a = a.parent;
    const idx = a ? p.devices.findIndex((d) => d.id === a!.userData.id) : -1;
    labels.push({
      o,
      original: o.material,
      semantic: label(idx < 0 ? 0 : kinds.indexOf(p.devices[idx].kind) + 1),
      instance: label(idx + 1),
    });
  });
  sun.position.set(-5 + 2 * uniform(), 10 + 3 * uniform(), 5 + 3 * uniform());
  sun.intensity = 1.9 + 1.3 * uniform();
  hemi.intensity = 1.25 + 0.7 * uniform();
  view.position.set(9 + 3 * uniform(), 12 + 2 * uniform(), 17 + 3 * uniform());
  view.lookAt(0, 0.7, -0.6);
  view.updateMatrixWorld();
  return {
    project: p,
    classes: [...kinds, 'workpiece'],
    camera: view.matrixWorld.toArray(),
    projection: view.projectionMatrix.toArray(),
    near: view.near,
    far: view.far,
    interval: WINDOW,
  };
}
function image() {
  gl.render(scene, view);
  return canvas.toDataURL('image/png').split(',')[1];
}
function frame() {
  const devices: number[][] = [],
    poses: number[][] = [],
    joints: number[][] = [];
  const frameState = sceneState(sim.p, sim.layout, sim.state);
  pieces.update(frameState.parts, frameState.trays);
  for (const { d, g, animate } of parts) {
    const u = sim.state.units[d.id],
      motion = frameState.stations[d.id],
      f = motion?.progress ?? 0,
      q = motion?.joints ?? d.joints;
    if (motion) {
      animate(motion);
      if (d.kind === 'agv') g.position.set(motion.position[0], 0, motion.position[1]);
    }
    g.updateMatrixWorld(true);
    poses.push(g.matrixWorld.toArray());
    joints.push(d.kind === 'robot' ? q : [0, 0, 0, 0, 0, 0]);
    devices.push([
      kinds.indexOf(d.kind) / kinds.length,
      ...modes.map((m) => Number(m === u?.mode)),
      (u?.queue.length ?? 0) / d.capacity,
      f,
      (u?.charge ?? 0) / 100,
      d.cycle / 30,
      g.position.x / 10,
      g.position.z / 10,
    ]);
  }
  scene.background = new T.Color('#36424b');
  const rgb = image();
  scene.overrideMaterial = depth;
  scene.background = new T.Color(1, 1, 1);
  const packed = image();
  scene.overrideMaterial = null;
  scene.background = new T.Color(0);
  for (const l of labels) l.o.material = l.semantic;
  const materials = (pieces.group.children as T.Mesh[]).map((m) => m.material);
  for (const m of pieces.group.children as T.Mesh[])
    m.material = label(m.userData.tray ? kinds.indexOf('pallet') + 1 : kinds.length + 1);
  const semantic = image();
  for (const l of labels) l.o.material = l.instance;
  for (const m of pieces.group.children as T.Mesh[])
    m.material = label(
      m.userData.tray ? trayInstanceLabel(m.userData.tray) : sim.p.devices.length + m.userData.part,
    );
  const ids = image();
  (pieces.group.children as T.Mesh[]).forEach((m, i) => (m.material = materials[i]));
  for (const l of labels) l.o.material = l.original;
  const clean = sim.observe(),
    measured = [...clean];
  measured[13] += (uniform() - 0.5) * 0.01;
  measured[19] += (uniform() - 0.5) * 0.04;
  measured[20] += (uniform() - 0.5) * 0.04;
  return {
    rgb,
    depth: packed,
    semantic,
    instance: ids,
    devices,
    workpieces: [...frameState.parts.values()].map((x) => ({ ...x, label: sim.p.devices.length + x.id })),
    trays: [...frameState.trays.values()].map((x) => ({ ...x, label: trayInstanceLabel(x.id) })),
    poses,
    joints,
    observation: clean,
    sensor_observation: measured,
    timestamp: sim.state.t,
  };
}
function step() {
  const action: [number, number, number] = [uniform(), uniform(), uniform()];
  const result = sim.step(action);
  sim.check();
  return { action, reward: result.reward, terminated: result.terminated };
}
Object.assign(window, { factoryCapture: { reset, frame, step } });
