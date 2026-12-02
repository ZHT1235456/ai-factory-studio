import { reward, type Action } from './engine';
import { rng } from './project';
export interface Dense {
  w: number[][];
  b: number[];
}
type Layers = Record<'encoder' | 'action' | 'transition' | 'head', Dense>;
export interface Weights {
  version: string;
  interval: number;
  features: number;
  mean: number[];
  std: number[];
  uncertainty: number[];
  context?: { schema: string; mean: number[]; std: number[] };
  layers: Layers;
  blend?: { weights: number[]; state_layers: Layers; projection: string };
}
export interface ForecastLimit {
  // Cumulative piece counts, measured from the rollout's starting snapshot.
  available: number;
  deliverable: number;
  pallets?: number;
  settled?: boolean;
}
const linear = (x: number[], l: Dense) =>
  l.b.map((bias, i) => {
    const row = l.w[i];
    let sum = bias;
    for (let j = 0; j < x.length; j++) sum += row[j] * x[j];
    return sum;
  });
function contextBias(w: Weights, context?: number[]) {
  if (!w.context) return undefined;
  const { schema, mean, std } = w.context;
  if (
    schema !== 'directed-line-v1' ||
    context?.length !== mean.length ||
    context.some((n) => !Number.isFinite(n))
  )
    throw Error('检查点需要当前项目的产线布局特征');
  const normalized = context.map((v, i) => Math.max(-6, Math.min(6, (v - mean[i]) / std[i])));
  return w.layers.encoder.w.map((row) => normalized.reduce((s, n, i) => s + n * row[2 * w.features + i], 0));
}
function delta(layers: Layers, pair: number[], a: Action, bias?: number[]) {
  const z = linear(pair, layers.encoder).map((v, i) => Math.tanh(v + (bias?.[i] ?? 0)));
  const act = linear(
    a.map((i) => i * 2 - 1),
    layers.action,
  ).map(Math.tanh);
  const next = linear([...z, ...act], layers.transition).map((v, i) => Math.tanh(z[i] + v));
  return linear(next, layers.head);
}
const requiredCounts = [
  [1, 0],
  [2, 4],
  [3, 8],
  [4, 12],
  [5, 20],
  [6, 16],
  [7, 24],
  [8, 28],
  [10, 20],
  [14, 16],
  [19, 16],
  [20, 16],
];
export function constrainForecast(raw: number[], current: number[], limit: ForecastLimit, delivered: number) {
  if (limit.settled) {
    const frozen = [...current];
    frozen.fill(0, 8, 11);
    return frozen;
  }
  const pred = [...raw];
  pred[8] = Math.min(Math.max(0, pred[8]), Math.max(0, limit.deliverable - delivered));
  if (limit.available <= delivered) pred[10] = 0;
  const remaining = Math.max(0, limit.available - delivered - pred[8]);
  pred[0] = Math.min(Math.max(0, pred[0]), remaining);
  if (remaining === 0) pred[21] = 0;
  let emptyTrays = limit.pallets ?? 0;
  if (pred.length === 26) {
    pred[25] = Math.max(0, current[25] - pred[8]);
    pred[24] = Math.min(pred[24], pred[0]);
    const returning = Math.min(
      emptyTrays,
      Math.max(0, pred[23]),
      limit.available === 0 ? current[23] : Infinity,
    );
    const atSource = emptyTrays - returning;
    pred[22] = Math.max(0, atSource - pred[0], Math.min(atSource, pred[22]));
    pred[23] = returning;
    emptyTrays = returning;
  }
  // These station classes only count physical parts and circulating empty trays. Some items
  // may instead occupy a sink, assembly station or another station outside these seven fields.
  const capacity = pred[0] + emptyTrays;
  const occupied = pred.slice(1, 8).reduce((n, value) => n + Math.max(0, value), 0);
  const scale = occupied > capacity ? capacity / occupied : 1;
  for (let i = 1; i <= 7; i++) pred[i] = Math.max(0, pred[i]) * scale;
  return pred;
}
function stepModel(
  w: Weights,
  h: number[],
  x: number[],
  a: Action,
  bias?: number[],
  context?: number[],
  limit?: ForecastLimit,
  delivered = 0,
) {
  if (x.length !== w.features || h.length !== w.features) throw Error('观测维度与模型不匹配');
  if (limit?.settled) return constrainForecast(x, x, limit, delivered);
  const norm = (v: number[]) => v.map((n, i) => (n - w.mean[i]) / w.std[i]);
  const n = norm(x),
    pair = [...norm(h), ...n],
    graph = delta(w.layers, pair, a, bias);
  const blind = w.blend ? delta(w.blend.state_layers, pair, a) : undefined;
  const pred = graph.map((g, i) => {
    const change = blind ? blind[i] + w.blend!.weights[i] * (g - blind[i]) : g;
    return (n[i] + change) * w.std[i] + w.mean[i];
  });
  if (w.blend && context) {
    if (w.blend.projection !== 'factory-observation-v1') throw Error('未知的观测约束版本');
    for (let i = 0; i < pred.length; i++) if (i !== 19 && i !== 20) pred[i] = Math.max(0, pred[i]);
    for (const i of [13, 14, 18]) pred[i] = Math.min(1, pred[i]);
    for (const [field, slot] of requiredCounts) if (context[slot] < 0.5) pred[field] = 0;
    if (w.features === 26) {
      pred[8] = Math.min(pred[8], Math.max(0, x[25]));
      pred[25] = Math.max(0, x[25]) - pred[8];
      pred[0] = Math.min(pred[0], pred[25]);
      pred[24] = Math.min(pred[24], pred[0]);
    }
    for (const i of [15, 16, 17]) pred[i] = x[i];
  }
  return limit ? constrainForecast(pred, x, limit, delivered) : pred;
}
export function predict(
  w: Weights,
  h: number[],
  x: number[],
  a: Action,
  context?: number[],
  limit?: ForecastLimit,
) {
  return stepModel(w, h, x, a, contextBias(w, context), context, limit);
}
function pathWithBias(
  w: Weights,
  h: number[],
  x: number[],
  actions: Action[],
  bias?: number[],
  context?: number[],
  limits?: ForecastLimit[],
) {
  const states: number[][] = [];
  let delivered = 0;
  for (const a of actions) {
    const y = stepModel(w, h, x, a, bias, context, limits?.[states.length], delivered);
    delivered += y[8];
    states.push(y);
    h = x;
    x = y;
  }
  return states;
}
export function rollout(
  w: Weights,
  h: number[],
  x: number[],
  actions: Action[],
  context?: number[],
  limits?: ForecastLimit[],
) {
  return pathWithBias(w, h, x, actions, contextBias(w, context), context, limits);
}
export function cem(
  w: Weights,
  h: number[],
  x: number[],
  seed: number,
  horizon = 4,
  population = 36,
  rounds = 4,
  context?: number[],
  limits?: ForecastLimit[],
) {
  const bias = contextBias(w, context);
  let r = seed >>> 0;
  const uniform = () => {
    r = rng(r);
    return (r + 0.5) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  const mean = Array(horizon * 3).fill(0.5) as number[],
    std = mean.map(() => 0.32);
  let bestScore = -Infinity,
    best: Action[] = [];
  for (let k = 0; k < rounds; k++) {
    const candidates = Array.from({ length: population }, () => {
      const vec = mean.map((m, i) => Math.min(1, Math.max(0, m + std[i] * normal())));
      const seq = Array.from({ length: horizon }, (_, i) => vec.slice(i * 3, i * 3 + 3) as Action);
      const path = pathWithBias(w, h, x, seq, bias, context, limits);
      const score = path.reduce((s, o, i) => s + reward(o) * 0.96 ** i, 0);
      if (score > bestScore) {
        bestScore = score;
        best = seq;
      }
      return { vec, score };
    });
    candidates.sort((a, b) => b.score - a.score);
    const elite = candidates.slice(0, Math.max(2, Math.floor(population * 0.2)));
    mean.forEach((old, i) => {
      const m = elite.reduce((a, c) => a + c.vec[i], 0) / elite.length;
      const sd = Math.sqrt(elite.reduce((a, c) => a + (c.vec[i] - m) ** 2, 0) / elite.length);
      mean[i] = 0.8 * m + 0.2 * old;
      std[i] = Math.max(0.055, 0.8 * sd + 0.2 * std[i]);
    });
  }
  return { actions: best, score: bestScore };
}
