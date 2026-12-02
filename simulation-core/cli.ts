import { createWriteStream, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { trajectory, layoutTrajectory, loopTrajectory } from './data';
import { layoutContext, contextFields, contextSchema } from './layoutContext';
import { auditFamilies } from './layoutFamilies';
import { demo, randomProject, parseProject, usesCirculation } from './project';
import { Factory } from './engine';
async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'generate' || cmd === 'generate-v2' || cmd === 'audit-layouts' || cmd === 'generate-loops') {
    const [out, count = '120', steps = '64', seed = '609'] = args;
    if (!out) throw Error('缺少数据文件路径');
    const file = createWriteStream(out, { flags: 'wx' });
    let rows = 0;
    const generator =
      cmd === 'generate-loops' ? loopTrajectory : cmd === 'generate-v2' ? trajectory : layoutTrajectory;
    for (let i = 0; i < Number(count); i++)
      for (const row of generator(
        Number(seed) + i * 7919,
        i,
        Number(steps),
        undefined,
        cmd === 'audit-layouts' ? auditFamilies[i % auditFamilies.length] : undefined,
      )) {
        if (!file.write(JSON.stringify(row) + '\n')) await once(file, 'drain');
        rows++;
      }
    file.end();
    await once(file, 'finish');
    console.log(JSON.stringify({ episodes: Number(count), rows, out }));
    return;
  }
  if (cmd === 'env') {
    let f = new Factory(args[0] ? parseProject(readFileSync(args[0], 'utf8')) : demo());
    for await (const line of createInterface({ input: process.stdin })) {
      try {
        const m = JSON.parse(line);
        let result: unknown;
        switch (m.op) {
          case 'reset':
            f = new Factory(
              m.project ? parseProject(JSON.stringify(m.project)) : randomProject(m.seed ?? 609),
            );
            result = usesCirculation(f.p) ? f.loopObservation() : f.observe();
            break;
          case 'step': {
            const transition = f.step(m.action, m.ticks ?? 12);
            result = usesCirculation(f.p)
              ? { ...transition, observation: f.loopObservation(transition.observation) }
              : transition;
            break;
          }
          case 'loop_observation':
            result = f.loopObservation();
            break;
          case 'get_state':
            result = f.get_state();
            break;
          case 'set_state':
            f.set_state(m.state);
            result = true;
            break;
          case 'render':
            result = f.render();
            break;
          case 'project':
            result = f.p;
            break;
          case 'layout_context':
            result = { schema: contextSchema, fields: contextFields, values: layoutContext(f.p, f.layout) };
            break;
          default:
            throw Error('未知环境操作');
        }
        console.log(JSON.stringify({ result }));
      } catch (e) {
        console.log(JSON.stringify({ error: String(e) }));
      }
    }
    return;
  }
  throw Error('用法: factory.cjs generate <new.jsonl> [episodes steps seed] | env [project]');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
