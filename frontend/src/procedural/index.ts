import * as T from 'three';
import { specs, type Device } from '../../../simulation-core/project';
import { batch, bin, paint } from './primitives';
import { transferTable } from './transferTable';
import { assembly, cnc, injection, inspection } from './machines';
import { vehicleCell } from './vehicleCell';
import { agv, conveyor, dock, pallet, rack, stacker } from './logistics';
import { facility } from './facilities';
export function buildAsset(d: Device) {
  if (d.vehicleRole) return vehicleCell(d);
  const g = new T.Group(),
    s = specs[d.kind],
    m = paint(d.color, d.material === '不锈钢' ? 0.84 : d.material === '铝合金' ? 0.7 : 0.34);
  switch (d.kind) {
    case 'cnc':
      cnc(g, m, d);
      break;
    case 'transfer':
      transferTable(g, m, d);
      break;
    case 'agv':
      agv(g, m, d);
      break;
    case 'conveyor':
      conveyor(g, m, d);
      break;
    case 'warehouse':
    case 'rack':
      rack(g, m, d, d.kind === 'warehouse');
      break;
    case 'source':
    case 'sink':
      dock(g, m, d);
      break;
    case 'inspection':
      inspection(g, m, d);
      break;
    case 'assembly':
      assembly(g, m, d);
      break;
    case 'injection':
      injection(g, m, d);
      break;
    case 'pallet':
      pallet(g);
      break;
    case 'tote':
      bin(g, 0, 0, 0, 0.6, 0.35, 0.4, m);
      break;
    case 'stacker':
      stacker(g, m);
      break;
    default:
      facility(g, m, d);
  }
  batch(g);
  g.scale.set((d.width / s[3]) * d.scale, (d.height / s[5]) * d.scale, (d.depth / s[4]) * d.scale);
  g.userData.device = d.id;
  return g;
}
