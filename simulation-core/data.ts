import { Factory, reward, WINDOW, type Action } from './engine';
import { closedLoopDemo, device, randomProject, rng, usesCirculation, type Project } from './project';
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
      dataset_version: row.observation.length === 22 ? 3 : 4,
      simulator: row.observation.length === 22 ? 'physical-line-v3' : 'closed-loop-v4',
      context_schema: contextSchema,
      split: project ? splitFor(id) : split,
      split_protocol: project ? 'within-project' : audit ? 'external-audit' : 'held-out-family',
      layout_family: project ? 'custom' : family,
      layout_id: (project ? 'custom' : family) + '-' + seed,
      layout_issues: f.layout.issues.length,
      layout_context: context,
    };
}
export function loopTrainingProject(seed: number, id: number) {
  const p = closedLoopDemo();
  let r = rng(seed);
  const random = () => (r = rng(r)) / 4294967296;
  const family = ['precision', 'single-cnc', 'dual-cnc'][id % 3];
  if (family !== 'precision') {
    const source = device('source', 'IN', 0, 0),
      belt = device('conveyor', 'CV', 3.1, 0);
    const main = [source, belt];
    let end = 5.1;
    for (let j = 0; j < (family === 'dual-cnc' ? 2 : 1); j++) {
      // Separate adjacent machine bodies with supported transfer decks.
      if (j) {
        main.push(device('conveyor', 'CV-2', end + 2, 0));
        end += 4;
      }
      main.push(device('cnc', 'CNC-' + j, end + 0.7, -1.68));
      end += 1.4;
    }
    main.push(device('conveyor', 'CV-OUT', end + 2, 0));
    end += 4;
    const qc = device('inspection', 'QC', end + 0.825, 0);
    const sink = device('sink', 'OUT', end + 2.7, 0);
    const cart = device('agv', 'RT', end + 4.5, 0);
    cart.route = [
      [0, 0],
      [0, 2.5],
      [-1.85 - cart.x, 2.5],
      [-1.85 - cart.x, 0],
    ];
    main.push(qc, sink);
    p.devices = [...main, cart];
    p.links = main.slice(1).map((d, i) => [main[i].id, d.id]);
    p.circuits = [
      { kind: 'pallet', stops: [sink.id, cart.id, source.id] },
      {
        kind: 'rework',
        stops: [qc.id, sink.id, cart.id, ...main.slice(0, -1).map((d) => d.id)],
        station: 'CNC-0',
        limit: 1,
        recoverable: 0.65,
      },
    ];
  }
  p.seed = seed;
  p.order = 6 + Math.floor(random() * 30);
  delete p.orders;
  p.devices.find((d) => d.kind === 'source')!.palletCount = 2 + Math.floor(random() * 10);
  for (const d of p.devices) {
    d.cycle = Math.max(2, Math.round(d.cycle * (0.7 + 0.8 * random())));
    d.failure *= random() * 3;
    if (d.kind === 'inspection') d.quality = 0.72 + 0.27 * random();
  }
  const repair = p.circuits!.find((c) => c.kind === 'rework')!;
  if (repair.kind === 'rework') repair.recoverable = 0.25 + 0.7 * random();
  if (random() < 0.15) p.circuits = p.circuits!.filter((c) => c.kind === 'pallet');
  return { p, family };
}
export function* loopTrajectory(seed: number, id: number, steps: number) {
  const { p, family } = loopTrainingProject(seed, id);
  const f = new Factory(p);
  if (f.layout.issues.length) throw Error(JSON.stringify(f.layout.issues));
  const context = layoutContext(p, f.layout);
  const halt =
    id % 4 === 0
      ? (p.devices.find((d) => d.kind === 'agv' && d.group === '空托盘回送') ?? p.devices.at(-1)!)
      : p.devices.find((d) => d.kind === 'cnc')!;
  for (const row of transitions(f, seed, id, steps, (n) => {
    if (n === 6 + (id % 8)) f.setStopped(halt.id, true);
    if (n === 10 + (id % 8)) f.setStopped(halt.id, false);
  }))
    yield {
      ...row,
      dataset_version: 4,
      simulator: 'closed-loop-v4',
      context_schema: contextSchema,
      split_protocol: 'held-out-episode',
      layout_family: family,
      layout_id: family + '-' + seed,
      layout_context: context,
    };
}
function* transitions(
  f: Factory,
  seed: number,
  id: number,
  steps: number,
  beforeWindow?: (n: number) => void,
) {
  const closed = usesCirculation(f.p);
  const observe = () => (closed ? f.loopObservation() : f.observe());
  let r = rng(seed ^ 0xab0123),
    prior = observe();
  for (let n = 0; n < steps; n++) {
    beforeWindow?.(n);
    const observation = observe(),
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
      next_observation: observe(),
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
