import type { Device } from './project';

/** A multiplier on the current line settings. For a source it meters only fresh releases. */
export type StationRates = Record<string, number>;
export const driveLabel: Partial<Record<Device['kind'], string>> = {
  source: '新料放行',
  conveyor: '辊道速度',
  cnc: '加工进给',
  injection: '成型节拍',
  assembly: '装配节拍',
  stacker: '堆垛速度',
  agv: '运输速度',
  robot: '轨迹速度',
};

export function stationRate(d: Device, rates?: StationRates) {
  const value = rates?.[d.id];
  if (!driveLabel[d.kind] || value === undefined || !Number.isFinite(value)) return 1;
  return Math.min(d.kind === 'robot' ? 1 : 1.25, Math.max(d.kind === 'source' ? 0 : 0.6, value));
}
