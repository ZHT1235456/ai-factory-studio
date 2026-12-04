// Drawing dimensions in micrometres. The two nominal thicknesses are automotive
// grades; the diameters, tolerances and process settings belong to this simulator.
export const spacerDrawings = {
  'GS-350': { nominal: 3500, tolerance: 12 },
  'GS-370': { nominal: 3700, tolerance: 12 },
} as const;
export type Drawing = keyof typeof spacerDrawings;
export const drawingIds = Object.keys(spacerDrawings) as Drawing[];
export const ringOD = 0.096,
  ringBore = 0.062,
  blankThickness = 0.004;
export const isDrawing = (id: unknown): id is Drawing =>
  typeof id === 'string' && Object.hasOwn(spacerDrawings, id);
export const mm = (um: number) => (um / 1000).toFixed(3);
export type SpacerOperation = 'feed' | 'datum' | 'grind' | 'wash' | 'gauge';
export type GaugeResult = '合格' | '返磨' | '隔离';
export interface Spacer {
  drawing: Drawing;
  thickness: number;
  datum?: boolean;
  ground?: number;
  grinder?: string;
  washed?: boolean;
  measured?: number;
  result?: GaugeResult;
}
export interface Reading {
  t: number;
  id: number;
  order: string;
  station: string;
  drawing: Drawing;
  measured: number;
  result: GaugeResult;
  passes: number;
}
export function grindSpacer(
  part: Spacer,
  machine: string,
  capability: number,
  sample: number,
  offset: number,
) {
  const { nominal, tolerance } = spacerDrawings[part.drawing];
  // A capable cycle finishes within the drawing band. Both tails of the
  // process distribution remain possible; a regrind can only remove stock.
  const error =
    sample < capability
      ? Math.round((2 * offset - 1) * (tolerance - 2))
      : (offset < 0.5 ? -1 : 1) * (tolerance + 5 + Math.round(Math.abs(2 * offset - 1) * 27));
  part.thickness = Math.min(part.thickness, nominal + error);
  part.ground = (part.ground ?? 0) + 1;
  part.grinder = machine;
  part.washed = false;
  delete part.result;
  delete part.measured;
}
export function gaugeSpacer(part: Spacer, noise: number, canRegrind: boolean): GaugeResult {
  const spec = spacerDrawings[part.drawing];
  part.measured = part.thickness + Math.round((2 * noise - 1) * 2);
  const delta = part.measured - spec.nominal;
  return Math.abs(delta) <= spec.tolerance ? '合格' : delta > 0 && canRegrind ? '返磨' : '隔离';
}
