import { edgeKey, type Layout } from './layout';
import type { Project } from './project';

interface Predecessor {
  from: string;
  arm?: string;
  sorter?: string;
}
export class ProductionRoutes {
  readonly physical: Set<string>;
  readonly connected: Set<string>;
  private readonly inputs = new Map<string, Predecessor[]>();
  private readonly sinks: string[];
  constructor(p: Project, layout: Layout) {
    this.sinks = p.devices.filter((d) => d.kind === 'sink').map((d) => d.id);
    this.physical = new Set(Object.keys(layout.edges));
    const normal = new Set(p.links.map(([a, b]) => edgeKey(a, b)));
    const sorters = new Set(p.devices.filter((d) => d.sorting).map((d) => d.id));
    const connect = (to: string, edge: Predecessor) => {
      const list = this.inputs.get(to) ?? [];
      list.push(edge);
      this.inputs.set(to, list);
    };
    for (const [from, to] of p.links) if (this.physical.has(edgeKey(from, to))) connect(to, { from });
    for (const plan of Object.values(layout.plans)) {
      const pick = edgeKey(plan.from, plan.robot),
        place = edgeKey(plan.robot, plan.to);
      this.physical.add(pick);
      this.physical.add(place);
      if (!normal.has(pick) || !normal.has(place)) continue;
      const sorter = sorters.has(plan.robot) && plan.task !== 'unload' ? plan.robot : undefined;
      // Keep pickup and placement paired. A machine's outfeed cannot act as a bypass for uncut blanks.
      connect(plan.to, { from: plan.from, arm: plan.robot, sorter });
      connect(plan.to, { from: plan.robot, sorter });
    }
    this.connected = this.reachable(new Set(p.devices.map((d) => d.id)));
  }
  reachable(open: ReadonlySet<string>, fixed?: Record<string, string>) {
    const queue = this.sinks.filter((id) => open.has(id)),
      reachable = new Set(queue);
    for (const to of queue)
      for (const { from, arm, sorter } of this.inputs.get(to) ?? []) {
        if (
          reachable.has(from) ||
          !open.has(from) ||
          (arm && !open.has(arm)) ||
          (sorter && fixed?.[sorter] && fixed[sorter] !== to)
        )
          continue;
        reachable.add(from);
        queue.push(from);
      }
    return reachable;
  }
}
