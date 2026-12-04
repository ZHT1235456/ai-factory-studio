import { Factory } from '../simulation-core/engine';
import { vehicleDemo } from '../simulation-core/vehicleProject';
const p = vehicleDemo(),
  first = new Factory(p);
// Stop the battery preparation station before it can issue its first pack.
const cases = [
  { name: '额定运行', stop: false, repair: false },
  { name: '电池断供后恢复', stop: true, repair: false },
  { name: '首车终检返修', stop: false, repair: true },
];
const runs = cases.map((c) => {
  const f = new Factory(p, first.get_state(), first.layout);
  if (c.stop) f.setStopped('KS-5', true);
  if (c.repair) f.inspectNext('GA-130', 'rework');
  let firstWait: number | null = null,
    peakWip = 0;
  let beforeRestart: unknown;
  for (let t = 0; t < 5000 && !f.settled(); t++) {
    if (t === 360 && c.stop) {
      beforeRestart = {
        t,
        good: f.state.good,
        issuedPacks: f.state.vehicleLine!.issued.battery,
        reason: f.state.units['GA-060'].reason,
      };
      f.setStopped('KS-5', false);
    }
    f.tick();
    f.check();
    peakWip = Math.max(peakWip, f.state.created - f.state.good - f.state.scrap);
    if (firstWait === null && f.state.units['GA-060'].reason?.startsWith('缺料')) firstWait = f.state.t;
  }
  if (!f.settled()) throw Error(c.name + ' 未完成');
  const ledger = f.state.vehicleLine!;
  return {
    name: c.name,
    end: f.state.t,
    good: f.state.good,
    scrap: f.state.scrap,
    peakWip,
    firstWait,
    beforeRestart,
    issued: ledger.issued,
    fitted: ledger.fitted,
    repairs: f.state.reworks ?? 0,
    first: ledger.receipts[0],
    last: ledger.receipts.at(-1),
    energy: f.state.energy,
  };
});
console.log(
  JSON.stringify(
    {
      seed: p.seed,
      devices: p.devices.length,
      productive: first.nodes.length,
      connections: p.links.length,
      layoutIssues: first.layout.issues,
      runs,
    },
    null,
    2,
  ),
);
