import { productive, type Device, type Project, type Point } from './project';
import { support } from './geometry';
import { fitInterface } from './layout';
import { transferDock } from './transferTable';
import { vehicleConnection, vehicleDock } from './vehicle';
export function port(d: Device, output: boolean): Point {
  const [x, , z] = support(d, output ? 1 : 0);
  return [x, z];
}
export function snapInput(project: Project, d: Device, selection: string[], tolerance = 0.6) {
  if (!productive(d) || ['source', 'agv'].includes(d.kind)) return;
  let best = tolerance,
    chosen: Device | undefined,
    shift: Point = [0, 0];
  for (const candidate of project.devices) {
    if (
      selection.includes(candidate.id) ||
      candidate.id === d.id ||
      !productive(candidate) ||
      ['sink', 'agv'].includes(candidate.kind)
    )
      continue;
    if ((candidate.vehicleRole || d.vehicleRole) && !vehicleConnection(candidate, d)) continue;
    const ref = candidate.vehicleRole ? vehicleDock(candidate, true, d) : support(candidate, 1);
    const input = d.vehicleRole
      ? vehicleDock(d, false, candidate)
      : d.kind === 'transfer'
        ? transferDock(d, false, ref)
        : support(d, 0);
    const end = candidate.kind === 'transfer' ? transferDock(candidate, true, input) : ref;
    const dx = end[0] - input[0],
      dz = end[2] - input[2],
      gap = Math.hypot(dx, dz);
    if (gap < best && typeof fitInterface(candidate, { ...d, x: d.x + dx, z: d.z + dz }, {}) !== 'string') {
      best = gap;
      chosen = candidate;
      shift = [dx, dz];
    }
  }
  if (!chosen) return;
  d.x += shift[0];
  d.z += shift[1];
  if (!project.links.some(([a, b]) => a === chosen!.id && b === d.id)) project.links.push([chosen.id, d.id]);
}
