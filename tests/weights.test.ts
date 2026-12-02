import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { predict, cem, rollout, type Weights } from '../simulation-core/model';
import type { Action } from '../simulation-core/engine';
for (const run of ['cpu-609', 'gpu-609', 'physical-v2-cpu', 'topology-v3-cpu', 'circulation-v4-cpu'])
  test(run + ' exported weights match PyTorch and plan bounded actions', () => {
    const root = 'experiments/' + run + '/';
    const w = JSON.parse(readFileSync(root + 'weights.json', 'utf8')) as Weights;
    const ref = JSON.parse(readFileSync(root + 'parity.json', 'utf8'));
    const out = predict(w, ref.history, ref.observation, ref.action, ref.layout_context);
    if (w.context) {
      assert.throws(() => predict(w, ref.history, ref.observation, ref.action), /布局特征/);
      const changed = predict(w, ref.history, ref.observation, ref.action, w.context.mean);
      assert.ok(changed.some((v, i) => Math.abs(v - out[i]) > 0.001));
    }
    assert.ok(Math.max(...out.map((v, i) => Math.abs(v - ref.expected[i]))) < 2e-4);
    const p = cem(w, ref.history, ref.observation, 9421, 3, 12, 2, ref.layout_context);
    assert.equal(p.actions.length, 3);
    assert.ok(p.actions.flat().every((a) => a >= 0 && a <= 1));
    assert.ok(
      rollout(w, ref.history, ref.observation, p.actions, ref.layout_context).flat().every(Number.isFinite),
    );
  });

test('packaged JS inference reproduces the independent 90-episode audit for one and four steps', () => {
  const dir = 'experiments/topology-v3-cpu/';
  const w = JSON.parse(readFileSync(dir + 'weights.json', 'utf8')) as Weights;
  const recorded = JSON.parse(readFileSync(dir + 'external-audit.json', 'utf8')).metrics.jepa;
  type Row = {
    episode_id: number;
    history: number[];
    observation: number[];
    next_observation: number[];
    action: Action;
    layout_context: number[];
  };
  const rows: Row[] = readFileSync('datasets/topology-audit-19000017.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  let squared = 0,
    fourth = 0,
    windows = 0;
  const error = (p: number[], y: number[]) => p.reduce((v, x, i) => v + ((x - y[i]) / w.std[i]) ** 2, 0);
  rows.forEach((r, i) => {
    const y = predict(w, r.history, r.observation, r.action, r.layout_context);
    squared += error(y, r.next_observation);
    if (r.layout_context[16] === 0) assert.equal(y[19], 0);
    if (rows[i + 3]?.episode_id !== r.episode_id) return;
    const last = rollout(
      w,
      r.history,
      r.observation,
      rows.slice(i, i + 4).map((r) => r.action),
      r.layout_context,
    )[3];
    fourth += error(last, rows[i + 3].next_observation);
    windows++;
  });
  assert.ok(Math.abs(Math.sqrt(squared / (rows.length * w.features)) - recorded.rmse) < 0.00005);
  assert.ok(Math.abs(Math.sqrt(fourth / (windows * w.features)) - recorded.rollout_rmse[3]) < 0.00005);
});
