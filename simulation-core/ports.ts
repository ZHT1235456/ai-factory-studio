import { productive, type Device, type Project, type Point } from './project';
import { support } from './geometry';
import { fitInterface } from './layout';
export function port(d: Device, output: boolean): Point {
  const [x, , z] = support(d, d.robotTended ? 0.5 : output ? 1 : 0);
  return [x, z];
}
export function snapInput(project: Project, d: Device, selection: string[], tolerance = 0.6) {
  if (!productive(d) || ['source', 'robot', 'agv'].includes(d.kind)) return;
  const input = port(d, false);
  let best = tolerance,
    chosen: Device | undefined;
  for (const candidate of project.devices) {
    if (
      selection.includes(candidate.id) ||
      candidate.id === d.id ||
      !productive(candidate) ||
      ['sink', 'robot', 'agv'].includes(candidate.kind)
    )
      continue;
    const end = port(candidate, true),
      dx = end[0] - input[0],
      dz = end[1] - input[1],
      gap = Math.hypot(dx, dz);
    if (gap < best && typeof fitInterface(candidate, { ...d, x: d.x + dx, z: d.z + dz }, {}) !== 'string') {
      best = gap;
      chosen = candidate;
    }
  }
  if (!chosen) return;
  const end = port(chosen, true);
  d.x += end[0] - input[0];
  d.z += end[1] - input[1];
  if (!project.links.some(([a, b]) => a === chosen!.id && b === d.id)) project.links.push([chosen.id, d.id]);
}
