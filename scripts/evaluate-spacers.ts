import { compareSpacerRush } from '../simulation-core/spacerTrial';
import weights from '../experiments/spacer-jepa-cpu/weights.json';
const trials = [609, 412, 809, 531, 731].map((seed) => compareSpacerRush(weights, undefined, seed));
for (const trial of trials)
  for (const row of trial.rows)
    if (!row.settled || row.good !== 28) throw Error('隔圈急单未完成 ' + trial.seed);
console.log(
  JSON.stringify(
    {
      nominalMicrometres: [3500, 3700],
      rushQuantity: 8,
      baselineQuantity: 20,
      control: 'Both branches use [0.5,0.5,0.5] and unit station multipliers throughout.',
      checkpoint: 'experiments/spacer-jepa-cpu/weights.json',
      trials,
    },
    null,
    2,
  ),
);
