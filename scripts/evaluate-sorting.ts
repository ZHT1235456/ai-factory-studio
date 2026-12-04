import { compareSorting } from '../simulation-core/sortingTrial';
import weights from '../experiments/circulation-v4-cpu/weights.json';

const seeds = [609, 412, 809, 531, 731];
const trials = seeds.flatMap((seed) => compareSorting(weights, seed));
const shortCycle = compareSorting(weights, 609, 13);
if ([...trials, ...shortCycle].some((r) => !r.settled || r.good !== 20 || r.trays !== 6))
  throw Error('分拣工单尚未收工');
console.log(
  JSON.stringify(
    {
      quantity: 20,
      randomFailures: false,
      yield: 1,
      controlWindow: 12,
      waitDefinition: '来料交接就绪到机械臂预约成功的累计仿真秒，只计完成的正向分拣。',
      parallelDefinition: '两个精加工工位同时持有工件且加工周期尚未结束的仿真秒。',
      trials,
      shortCycle,
    },
    null,
    2,
  ),
);
