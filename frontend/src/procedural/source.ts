import * as T from 'three';
import {
  carrierHeight,
  carrierLipBase,
  carrierRadius,
  partHalfHeight,
  partRadius,
  scales,
} from '../../../simulation-core/geometry';
import {
  blankPitch,
  feedCycle,
  feedDimensions,
  rollerRadius,
  type FeedDimensions,
  type FeedPose,
} from '../../../simulation-core/sourceFeed';
import type { Device } from '../../../simulation-core/project';
import { blankGeometry, blankSteel, spacerGeometry, spacerSteel } from './blank';
import { blankThickness, ringOD } from '../../../simulation-core/spacers';
import {
  amber,
  box,
  cyl,
  group,
  ink,
  mesh,
  paint,
  plate,
  rubber,
  silver,
  steel,
  type Mat,
} from './primitives';

const padWidth = 0.022,
  jawStroke = 0.042,
  forkSpacing = 0.069;
const paintBlue = paint('#536e7c');

function poweredDeck(g: T.Group, h: FeedDimensions) {
  const half = Math.min(0.24, h.depth * 0.23);
  const centers = [h.x];
  for (const end of [h.left + rollerRadius, h.right - rollerRadius]) {
    const length = Math.abs(end - h.x);
    const steps = Math.max(1, Math.floor(length / 0.135));
    for (let j = 1; j <= steps; j++) centers.push(h.x + ((end - h.x) * j) / steps);
  }
  for (const x of centers) cyl(g, silver, x, h.deck - rollerRadius, 0, 2 * rollerRadius, 2 * half, 'z');
  for (const side of [-1, 1]) {
    box(g, paintBlue, 0, h.deck - 0.12, side * (half + 0.012), h.right - h.left, 0.103, 0.024);
    for (const x of [h.left * 0.74, h.right * 0.74])
      box(
        g,
        steel,
        x,
        (h.deck + h.deck * 0.58) / 2 - 0.061,
        side * half,
        0.051,
        Math.max(0.02, h.deck * 0.42 - 0.122),
        0.045,
      );
  }
  cyl(g, ink, h.right * 0.68, h.deck - 0.14, -half - 0.047, 0.12, 0.085, 'z');
  const marks = new T.InstancedMesh(
    new T.BoxGeometry(0.009, 0.002, half * 1.87),
    paint('#616d70'),
    centers.length,
  );
  marks.name = 'feedRollMarks';
  marks.userData.centers = centers;
  marks.frustumCulled = false;
  g.add(marks);
}

function blankInfeed(g: T.Group, h: FeedDimensions, m: Mat, spacer: boolean) {
  const end = h.x + 0.14,
    length = end - h.rawLeft;
  box(g, ink, (end + h.rawLeft) / 2, h.rawBed - 0.046, h.rawZ, length, 0.093, 0.246, true);
  box(g, rubber, (end + h.rawLeft) / 2, h.rawBed - 0.008, h.rawZ, length, 0.016, 0.217);
  for (const side of [-1, 1])
    box(g, silver, (end + h.rawLeft) / 2, h.rawBed + 0.009, h.rawZ + side * 0.116, length, 0.023, 0.012);
  for (const x of [h.rawLeft + 0.095, h.x])
    box(
      g,
      paintBlue,
      x,
      (h.rawBed - 0.09 + h.deck * 0.58) / 2,
      h.rawZ,
      0.077,
      Math.max(0.02, h.rawBed - 0.09 - h.deck * 0.58),
      0.172,
    );
  const magazineX = h.x - 2 * blankPitch;
  const magazine = group(g, 'rawMagazine', magazineX, h.rawBed, h.rawZ);
  const half = spacer ? blankThickness / 2 : partHalfHeight;
  if (spacer)
    for (const x of [-1, 1])
      for (const z of [-1, 1]) box(magazine, silver, x * 0.037, 0.064, z * 0.037, 0.005, 0.127, 0.005);
  // Corner guides leave the downstream face open at belt level. Opposed feed rollers
  // hold the rest of the column while the belt extracts the lowest blank.
  for (const side of [-1, 1]) {
    for (const x of [-0.103, 0.103]) box(magazine, silver, x, 0.215, side * 0.103, 0.017, 0.43, 0.017);
    box(magazine, m, 0, 0.49, side * 0.115, 0.239, 0.232, 0.012);
    box(magazine, m, side * 0.115, 0.49, 0, 0.012, 0.232, 0.22);
    const wheelRadius = partHalfHeight / Math.PI;
    const z = side * (partRadius + wheelRadius);
    box(magazine, paintBlue, -0.056, 0.189, z, 0.044, 0.117, 0.046);
    const wheel = group(
      magazine,
      side < 0 ? 'stockMeterL' : 'stockMeterR',
      0,
      spacer ? 0.023 : 0.184,
      spacer ? side * (ringOD / 2 + wheelRadius) : z,
    );
    cyl(wheel, rubber, 0, 0, 0, 2 * wheelRadius, 0.069, 'x');
    cyl(wheel, silver, 0.037, 0, 0, 0.03, 0.008, 'x');
    box(wheel, amber, 0.042, 0, 0.006, 0.004, 0.006, 0.014);
  }
  box(magazine, paintBlue, 0, 0.614, 0, 0.247, 0.023, 0.248, true);
  plate(magazine, 'BLANK  IN', 0, 0.485, 0.123, 0.202, 0.055);
  const shaft = group(g, 'stockDrive', h.x - 0.032, h.rawBed - 0.047, h.rawZ + 0.139);
  cyl(shaft, steel, 0, 0, 0, blankPitch / Math.PI, 0.022, 'z');
  box(shaft, ink, 0.019, 0, 0.012, 0.026, 0.009, 0.002);
  const stock = group(g, 'blankStock', h.x, h.rawBed + half, h.rawZ);
  const geometry = spacer ? spacerGeometry() : blankGeometry(),
    material = spacer ? spacerSteel : blankSteel;
  for (let i = 0; i < 3; i++) {
    const parent = i === 0 ? group(stock, 'stagedBlank') : stock;
    mesh(parent, geometry, material, -i * blankPitch, 0, 0);
  }
  const column = group(magazine, 'rawColumn', 0, half, 0);
  for (let i = 1; i <= (spacer ? 19 : 4); i++) mesh(column, geometry, material, 0, i * 2 * half, 0);
}

function pickSlide(g: T.Group, h: FeedDimensions, spacer: boolean) {
  const top = h.beam,
    end = 0.105;
  // Two rear columns carry a cantilevered cross slide. Both ends of the load lane stay open.
  for (const side of [-1, 1]) {
    const x = h.x + side * 0.173;
    box(g, paintBlue, x, (top + h.deck * 0.59) / 2, h.rawZ - 0.083, 0.045, top - h.deck * 0.59, 0.051);
    box(g, silver, x, top - 0.023, (h.rawZ - 0.1 + end) / 2, 0.04, 0.056, end - h.rawZ + 0.1);
  }
  box(g, paintBlue, h.x, top - 0.014, h.rawZ - 0.085, 0.39, 0.076, 0.065);
  box(g, ink, h.x, top - 0.014, end, 0.39, 0.075, 0.049);
  cyl(g, ink, h.x + 0.064, top, h.rawZ - 0.071, 0.067, 0.085, 'z');
  box(g, rubber, h.x + 0.064, top - 0.012, (h.rawZ + end) / 2, 0.014, 0.012, end - h.rawZ);
  const carriage = group(g, 'blankCarriage', h.x, top, 0);
  box(carriage, amber, 0, -0.043, 0, 0.369, 0.061, 0.098, true);
  box(carriage, ink, 0, 0.014, 0, 0.114, 0.069, 0.089);
  const quill = group(carriage, 'blankQuill');
  for (const x of [-0.03, 0.03]) cyl(quill, silver, x, -0.5, 0, 0.018, 1);
  const tool = group(carriage, 'blankTool');
  tool.rotation.y = Math.PI / 2; // Open across the infeed, clear of the next blank in the queue.
  box(tool, amber, 0, 0.125, 0, 0.245, 0.071, 0.078, true);
  box(tool, ink, 0, 0.089, 0, 0.246, 0.019, 0.068);
  if (spacer)
    for (const x of [-0.039, 0.039]) {
      cyl(tool, silver, x, 0.048, 0, 0.014, 0.081);
      cyl(tool, rubber, x, 0.004, 0, 0.014, 0.008);
    }
  for (const side of [-1, 1]) {
    const jaw = group(tool, side < 0 ? 'blankJawL' : 'blankJawR');
    box(jaw, ink, side * 0.012, 0.059, 0, 0.029, 0.09, 0.058);
    box(jaw, rubber, 0, 0.032, 0, padWidth, 0.037, 0.054);
  }
}

function carrierMagazine(g: T.Group, h: FeedDimensions, count: number) {
  const top = h.shelf + count * carrierHeight + 0.067,
    sideX = carrierRadius + 0.037;
  for (const side of [-1, 1]) {
    for (const z of [-0.104, 0.104])
      box(
        g,
        silver,
        h.x + side * sideX,
        (top + h.deck * 0.56) / 2,
        h.bankZ + z,
        0.023,
        top - h.deck * 0.56,
        0.023,
      );
    box(g, paintBlue, h.x + side * sideX, top, h.bankZ, 0.037, 0.043, 0.249);
    box(
      g,
      paintBlue,
      h.x + side * (sideX + 0.018),
      h.shelf + carrierHeight + carrierLipBase - 0.005,
      h.bankZ,
      0.071,
      0.048,
      0.086,
    );
    const pawl = group(g, side < 0 ? 'trayPawlL' : 'trayPawlR');
    box(pawl, amber, side * 0.022, 0, 0, 0.044, 0.009, 0.046);
  }
  box(g, paintBlue, h.x, top, h.bankZ + 0.115, 2 * sideX + 0.039, 0.04, 0.027);
  const guideY = h.deck - 0.19;
  for (const side of [-1, 1])
    box(g, silver, h.x + side * forkSpacing, guideY, h.bankZ / 2, 0.036, 0.038, h.bankZ + 0.26);
  const shoe = group(g, 'traySlide', h.x, guideY, 0);
  box(shoe, paintBlue, 0, 0, 0, 0.214, 0.055, 0.14);
  const lift = group(shoe, 'trayFork');
  const ram = group(shoe, 'trayLiftRam');
  for (const side of [-1, 1]) {
    box(lift, steel, side * forkSpacing, -0.014, 0, 0.028, 0.028, 0.221);
    cyl(shoe, ink, side * forkSpacing, 0.052, 0, 0.032, 0.104);
    cyl(ram, silver, side * forkSpacing, 0.5, 0, 0.022, 1);
  }
}

export function sourceFeeder(root: T.Group, d: Device, material: Mat) {
  const h = feedDimensions(d),
    [sx, sy, sz] = scales(d);
  const g = group(root, 'sourceFeeder');
  g.scale.set(1 / sx, 1 / sy, 1 / sz);
  poweredDeck(g, h);
  blankInfeed(g, h, material, d.spacerOperation === 'feed');
  pickSlide(g, h, d.spacerOperation === 'feed');
  if (d.palletCount) carrierMagazine(g, h, d.palletCount);
  bindSource(g, d)(feedCycle(h, 'idle', 0, false));
}

export function bindSource(model: T.Object3D, d: Device) {
  const h = feedDimensions(d);
  const get = (name: string) => model.getObjectByName(name)!;
  const carriage = get('blankCarriage'),
    tool = get('blankTool'),
    quill = get('blankQuill');
  const stock = get('blankStock'),
    column = get('rawColumn'),
    meters = [get('stockMeterL'), get('stockMeterR')],
    lead = get('stagedBlank'),
    pulley = get('stockDrive');
  const jaws = [get('blankJawL'), get('blankJawR')];
  if (d.spacerOperation === 'feed') for (const jaw of jaws) jaw.visible = false;
  const slide = get('traySlide'),
    fork = get('trayFork'),
    ram = get('trayLiftRam'),
    pawls = [get('trayPawlL'), get('trayPawlR')];
  const marks = get('feedRollMarks') as T.InstancedMesh;
  const centers = marks.userData.centers as number[],
    matrix = new T.Matrix4();
  let previousTravel = NaN;
  return (p: FeedPose) => {
    carriage.position.z = p.headZ;
    tool.position.y =
      p.headY - carriage.position.y + (d.spacerOperation === 'feed' ? blankThickness - partHalfHeight : 0);
    quill.position.y = -0.063;
    quill.scale.y = Math.max(0.015, quill.position.y - tool.position.y - 0.158);
    for (let i = 0; i < 2; i++)
      jaws[i].position.x = (i ? 1 : -1) * (partRadius + padWidth / 2 + jawStroke * (1 - p.grip));
    stock.position.x = h.x + blankPitch * p.index;
    column.position.y =
      (d.spacerOperation === 'feed' ? blankThickness / 2 : partHalfHeight) * (1 - 2 * p.drop);
    meters[0].rotation.x = 2 * Math.PI * p.drop;
    meters[1].rotation.x = -2 * Math.PI * p.drop;
    lead.visible = p.mode !== 'feed';
    pulley.rotation.z = -2 * Math.PI * p.index;
    if (slide) {
      slide.position.z = p.forkZ;
      fork.position.y = p.forkY - slide.position.y;
      ram.scale.y = fork.position.y - 0.028;
      for (let i = 0; i < 2; i++)
        pawls[i].position.set(
          h.x + (i ? 1 : -1) * (0.125 + 0.028 * (1 - p.latch)),
          h.shelf + carrierHeight + carrierLipBase - 0.0045,
          h.bankZ,
        );
    }
    if (previousTravel !== p.feedTravel) {
      const angle = -p.feedTravel / rollerRadius;
      matrix.makeRotationZ(angle);
      for (let i = 0; i < centers.length; i++) {
        matrix.setPosition(
          centers[i] - rollerRadius * Math.sin(angle),
          h.deck - rollerRadius + rollerRadius * Math.cos(angle),
          0,
        );
        marks.setMatrixAt(i, matrix);
      }
      marks.instanceMatrix.needsUpdate = true;
      previousTravel = p.feedTravel;
    }
  };
}
