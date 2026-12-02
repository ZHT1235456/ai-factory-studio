import type { Action } from '../../../simulation-core/engine';
import { constrainForecast, type ForecastLimit } from '../../../simulation-core/model';

export interface RemoteForecastInput {
  run: string;
  history: number[];
  observation: number[];
  actions: Action[];
  layout_context: number[];
  limits: ForecastLimit[];
}
interface Response {
  model: string;
  pred: number[][];
  latency_ms: number;
  applied_limits?: boolean;
}

export async function remoteForecast(
  input: RemoteForecastInput,
  infer: (input: RemoteForecastInput) => Promise<Response>,
  signal: AbortSignal,
): Promise<Response> {
  const full = await infer(input);
  signal.throwIfAborted();
  if (full.applied_limits) return full;

  // Older servers project a learned observation but do not know the current orders. Once any
  // value changes, the next inference must start from that corrected pair of observations.
  let history = input.history,
    current = input.observation,
    delivered = 0,
    changed = false;
  let latency = full.latency_ms;
  const pred: number[][] = [];
  for (const [i, limit] of input.limits.entries()) {
    let raw = full.pred[i];
    if (changed && !limit.settled) {
      const step = await infer({
        ...input,
        history,
        observation: current,
        actions: [input.actions[i]],
        limits: [limit],
      });
      signal.throwIfAborted();
      raw = step.pred[0];
      latency += step.latency_ms;
    }
    const next = constrainForecast(raw, current, limit, delivered);
    changed ||= next.some((v, j) => v !== raw[j]);
    pred.push(next);
    delivered += next[8];
    history = current;
    current = next;
  }
  return { model: full.model, pred, latency_ms: latency, applied_limits: true };
}
