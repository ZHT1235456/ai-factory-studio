import { Factory, reward, WINDOW, type Action } from './engine';
import { randomProject, rng, type Project } from './project';
import { familyFor, familyProject, type AuditFamily } from './layoutFamilies';
import { contextSchema, layoutContext } from './layoutContext';
export const splitFor = (i: number) => (i % 10 === 9 ? 'test' : i % 10 === 8 ? 'validation' : 'train');
export function* trajectory(seed: number, id: number, steps: number, project?: Project) {
  const p = project ? { ...project, seed } : randomProject(seed);
  yield* transitions(new Factory(p), seed, id, steps);
}
export function* layoutTrajectory(
  seed: number,
  id: number,
  steps: number,
  project?: Project,
  audit?: AuditFamily,
) {
  const { family, split } = audit ? { family: audit, split: 'test' } : familyFor(id);
  const fault = rng(rng(seed ^ 0x572b1893)) / 4294967296 < 0.15;
  const p = project ? { ...project, seed } : familyProject(family, seed, fault);
  const f = new Factory(p);
  const context = layoutContext(p, f.layout);
  for (const row of transitions(f, seed, id, steps))
    yield {
      ...row,
      dataset_version: 3,
      simulator: 'physical-line-v3',
      context_schema: contextSchema,
      split: project ? splitFor(id) : split,
      split_protocol: project ? 'within-project' : audit ? 'external-audit' : 'held-out-family',
      layout_family: project ? 'custom' : family,
      layout_id: (project ? 'custom' : family) + '-' + seed,
      layout_issues: f.layout.issues.length,
      layout_context: context,
    };
}
function* transitions(f: Factory, seed: number, id: number, steps: number) {
  let r = rng(seed ^ 0xab0123),
    prior = f.observe();
  for (let n = 0; n < steps; n++) {
    const observation = f.observe(),
      timestamp = f.state.t;
    const action = [0, 0, 0].map(() => {
      r = rng(r);
      return r / 4294967296;
    }) as Action;
    const next = f.step(action);
    f.check();
    yield {
      dataset_version: 2,
      simulator: 'physical-cell-v2',
      episode_id: id,
      timestamp,
      history: prior,
      observation,
      action,
      next_observation: next.observation,
      reward: reward(next.observation),
      terminated: next.terminated,
      truncated: n === steps - 1 && !next.terminated,
      random_seed: seed,
      split: splitFor(id),
      interval: WINDOW,
    };
    prior = observation;
    if (next.terminated) break;
  }
}
