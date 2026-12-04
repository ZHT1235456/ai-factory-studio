import { device, type Device, type Project } from './project';
import { mainStages, stageNames, kitNames, kits, roleKind, type VehicleRole } from './vehicle';

export function vehicleDemo(): Project {
  const devices: Device[] = [],
    links: Project['links'] = [];
  const put = (
    role: VehicleRole,
    id: string,
    x: number,
    z: number,
    yaw: number,
    width: number,
    depth: number,
    cycle: number,
    group: string,
  ) => {
    const d = device(roleKind(role), id, x, z, group);
    Object.assign(d, {
      vehicleRole: role,
      name: stageNames[role],
      yaw,
      width,
      depth,
      height: 3.8,
      cycle,
      capacity: 1,
      quality: role === 'audit' ? 0.965 : 1,
      failure: 0,
      kw: role === 'battery' || role === 'marriage' ? 12 : role === 'water' ? 9 : 4,
    });
    devices.push(d);
    return d;
  };
  const pitch = 7.2,
    gap = 12,
    depth = 5.9;
  const cycles = [18, 20, 24, 22, 30, 32, 20, 26, 24, 23, 26, 24, 21, 12];
  const line = mainStages.map((role, i) => {
    const back = i >= 7,
      n = back ? 13 - i : i,
      x = (n - 3) * pitch;
    const group =
      i < 4 ? '01 · 车身与内饰' : i < 7 ? '02 · 底盘合装' : i < 9 ? '03 · 车门与车轮' : '04 · 整车检测与交付';
    return put(
      role,
      'GA-' + String((i + 1) * 10).padStart(3, '0'),
      x,
      back ? gap / 2 : -gap / 2,
      back ? 180 : 0,
      pitch,
      depth,
      cycles[i],
      group,
    );
  });
  const radius = gap / 2,
    turnWidth = radius + 2.7;
  const turn = put(
    'turn',
    'SK-070',
    line[6].x + pitch / 2 + turnWidth / 2,
    0,
    0,
    turnWidth,
    (gap * 7) / 5,
    9,
    '02 · 底盘合装',
  );
  const path = [...line.slice(0, 7), turn, ...line.slice(7)];
  for (let i = 1; i < path.length; i++) links.push([path[i - 1].id, path[i].id]);
  for (const [i, kit] of kitNames.entries()) {
    const main = line.find((d) => d.vehicleRole === kit)!,
      side = main.z < 0 ? -1 : 1;
    const entry = main.z + (side * depth) / 2,
      group = '05 · 模块顺序供料';
    const lane = put('kitLane', 'SQ-' + (i + 1), main.x, entry + side * 2, side * 90, 4, 5.2, 8, group);
    const source = put(
      'kitSource',
      'KS-' + (i + 1),
      main.x,
      entry + side * 6.6,
      side * 90,
      5.2,
      5.2,
      [22, 21, 28, 30, 31, 20, 28, 25][i],
      group,
    );
    lane.vehicleKit = source.vehicleKit = kit;
    lane.name = kits[kit][0] + '输送台';
    source.name = kits[kit][0] + '备料位';
    links.push([source.id, lane.id], [lane.id, main.id]);
  }
  const audit = line[12],
    fix = put(
      'repair',
      'RW-01',
      audit.x,
      audit.z + depth / 2 + 3.1,
      -90,
      6.2,
      5.6,
      48,
      '04 · 整车检测与交付',
    );
  links.push([audit.id, fix.id], [fix.id, audit.id]);
  for (const [i, x] of [-21.6, -7.2, 7.2, 21.6].entries()) {
    const rack = device('rack', 'RACK-' + (i + 1), x, -20.3, '06 · 车间物流与设施');
    Object.assign(rack, { width: 5.2, height: 3.1, name: '模块周转货架' });
    devices.push(rack);
    const rack2 = { ...rack, id: 'RACK-' + (i + 5), z: 20.3 };
    devices.push(rack2);
    const plc = device('plc', 'PLC-' + (i + 1), x + 0.4, 0, '06 · 车间物流与设施');
    plc.name = '线体控制柜';
    devices.push(plc);
  }
  return {
    version: 1,
    name: '纯电乘用车 · 整车总装工厂',
    product: 'ev-assembly',
    seed: 609,
    order: 24,
    autoDispatch: true,
    orders: [{ id: 'EV-24', quantity: 24, release: 0, due: 2400, priority: 1 }],
    devices,
    links,
  };
}
