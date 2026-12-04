import { compareSorting } from '../simulation-core/sortingTrial';
import weights from '../experiments/circulation-v4-cpu/weights.json';
import previous from '../docs/verification/v0.9.0/sorting-trials.json';

const seeds = [609, 412, 809, 531, 731];
const trials = seeds.flatMap((seed) => compareSorting(weights, seed));
const shortCycle = compareSorting(weights, 609, 13);
const comparison = seeds.map((seed) => ({
  seed,
  previousJEPA: previous.trials.find((row) => row.seed === seed && row.mode === 'auto')!.delivery,
  transferFixed: trials.find((row) => row.seed === seed && row.mode === 'fixed')!.delivery,
  transferJEPA: trials.find((row) => row.seed === seed && row.mode === 'auto')!.delivery,
}));
if ([...trials, ...shortCycle].some((r) => !r.settled || r.good !== 20 || r.trays !== 6))
  throw Error('分拣工单尚未收工');
console.log(
  JSON.stringify(
    {
      quantity: 20,
      randomFailures: false,
      yield: 1,
      controlWindow: 12,
      previousBaseline: 'docs/verification/v0.9.0/sorting-trials.json',
      comparison,
      waitDefinition: '工件进入分流台后等待可用出口的累计仿真秒，扣除入料一拍。',
      parallelDefinition: '两个精加工工位同时持有工件且加工周期尚未结束的仿真秒。',
      trials,
      shortCycle,
    },
    null,
    2,
  ),
);
