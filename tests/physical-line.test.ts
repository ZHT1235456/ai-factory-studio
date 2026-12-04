import assert from 'node:assert/strict';
import test from 'node:test';
import { Factory } from '../simulation-core/engine';
import { demo, device, parseProject, type Project } from '../simulation-core/project';
import { distance, support } from '../simulation-core/geometry';
import { sceneState } from '../simulation-core/sceneState';
import { compileLayout, edgeKey } from '../simulation-core/layout';
import { port, snapInput } from '../simulation-core/ports';

function smallLine(): Project {
  const p = demo();
  p.name = '自建辊道移载线';
  p.order = 12;
  const r = device('transfer','TR',-0.7,-0.75);
  r.width=2.2; r.depth=.75;
  p.devices = [
    device('source', 'in', -6.9, -0.75),
    device('conveyor', 'belt', -3.8, -0.75),
    r,
    device('sink', 'out', 1.45, -0.75),
  ];
  p.links = [
    ['in', 'belt'],
    ['belt', r.id],
    [r.id, 'out'],
  ];
  for (const d of p.devices) d.failure = 0;
  return p;
}
test('默认产线在正反设备列表顺序都能贯穿两道加工和连续交接', () => {
  for (const reverse of [false, true]) {
    const p = demo();
    if (reverse) p.devices.reverse();
    const f = new Factory(p);
    assert.deepEqual(f.layout.issues, []);
    const visited = new Set<string>();
    for (let i = 0; i < 220; i++) {
      f.tick();
      f.check();
      const frame = sceneState(p, f.layout, f.state);
      assert.equal(frame.parts.size, f.state.created - f.state.good - f.state.scrap);
      const q = frame.parts.get(1);
      if (q) visited.add(q.owner);
    }
    assert.ok(f.state.good > 0);
    for (const id of [
      'IN-01',
      'CV-01',
      'CNC-01',
      'CV-LINK',
      'CNC-02',
      'CV-02',
      'QC-01',
      'AGV-01',
      'AS-01',
      'OUT-01',
    ])
      assert.ok(visited.has(id), id);
  }
});
test('屏幕插值在每次权威状态切换的两端连续，包括暂停和 AGV 空返', () => {
  const p = demo(),
    f = new Factory(p);
  let returned = false,
    maxJump = 0;
  for (let i = 0; i < 250; i++) {
    const prev = f.get_state();
    f.tick();
    const old = sceneState(p, f.layout, prev),
      head = sceneState(p, f.layout, f.state, prev, 0);
    const tail = sceneState(p, f.layout, f.state, prev, 1),
      next = sceneState(p, f.layout, f.state);
    for (const [id, a] of old.parts)
      assert.ok(distance(a.point, head.parts.get(id)!.point) < 0.001, '前帧边界 ' + id + ' / ' + i);
    for (const [id, a] of next.parts)
      assert.ok(distance(a.point, tail.parts.get(id)!.point) < 0.001, '后帧边界 ' + id + ' / ' + i);
    let frame = head;
    for (let k = 1; k <= 12; k++) {
      const following = sceneState(p, f.layout, f.state, prev, k / 12);
      for (const [id, part] of frame.parts) {
        const b = following.parts.get(id);
        if (b) maxJump = Math.max(maxJump, distance(part.point, b.point));
      }
      frame = following;
    }
    if (f.state.units['AGV-01'].returnLeft) {
      returned = true;
      assert.equal(f.state.units['AGV-01'].active, null);
    }
  }
  assert.ok(returned);
  assert.ok(maxJump < 0.55, '1/12 s 内位移 ' + maxJump);
});
test('用户改动距离、高度、朝向、可用台面、障碍后会阻止不可能的交接，工件守恒', () => {
  for (const [alter, why] of [
    [
      (p: Project) => {
        p.devices[0].x -= 2;
      },
      '水平间距',
    ],
    [
      (p: Project) => {
        p.devices[0].height *= 1.5;
      },
      '台面高差',
    ],
    [
      (p: Project) => {
        const [source, belt] = p.devices;
        belt.depth = 0.24;
        source.yaw = -35;
        const end = support(source, 1),
          start = support(belt, 0);
        source.x += start[0] - end[0] - 0.077;
        source.z += start[2] - end[2];
      },
      '方向',
    ],
    [
      (p: Project) => {
        p.devices[2].depth = .18;
      },
      '完整承托',
    ],
    [
      (p: Project) => {
        p.devices[2].z += 5;
      },
      '水平间距',
    ],
    [
      (p: Project) => {
        p.devices[1].depth = 0.08;
      },
      '输送面',
    ],
    [
      (p: Project) => {
        // Fence intersects the receiving table.
        const fence = device('fence', 'barrier', -1.74, -0.75);
        fence.width = 0.06;
        p.devices.push(fence);
      },
      '实体重叠',
    ],
  ] as const) {
    const p = smallLine();
    alter(p);
    const f = new Factory(parseProject(JSON.stringify(p)));
    assert.ok(
      f.layout.issues.some((i) => i.message.includes(why)),
      why + ' ' + JSON.stringify(f.layout.issues),
    );
    for (let i = 0; i < 150; i++) {
      f.tick();
      f.check();
    }
    assert.equal(f.state.good, 0);
    assert.ok(f.metrics().wip > 0);
  }
});
test('旋转和斜面、弯带端口与实物相符，吸附时校验高度和方向', () => {
  const p = smallLine(),
    belt = p.devices[1],
    out = p.devices[3];
  belt.section = '倾斜';
  belt.yaw = 90;
  assert.ok(support(belt, 1)[1] > support(belt, 0)[1] + 0.6);
  belt.section = '转弯';
  const pt = port(belt, true),
    inner = support(belt, 0.999);
  out.yaw = (-Math.atan2(pt[1] - inner[2], pt[0] - inner[0]) * 180) / Math.PI;
  const input = port(out, false);
  out.x += pt[0] - input[0] + 0.08;
  out.z += pt[1] - input[1];
  const pair = { ...p, devices: [belt, out], links: [] as [string, string][] };
  snapInput(pair, out, [out.id]);
  assert.deepEqual(pair.links, [[belt.id, out.id]]);
  assert.ok(compileLayout(pair).edges[edgeKey(belt.id, out.id)]);
});
test('阻断 AGV 路点会留料，返程到装载位之前不能接下一件', () => {
  const p = demo(),
    agv = p.devices.find((d) => d.kind === 'agv')!;
  agv.route[agv.route.length - 1] = [-4, -3];
  const f = new Factory(p);
  assert.ok(f.layout.issues.some((i) => i.devices.includes(agv.id)));
  for (let i = 0; i < 240; i++) {
    f.tick();
    f.check();
  }
  assert.equal(f.state.good, 0);
  assert.ok(f.state.units['QC-01'].active || f.state.units['CNC-02'].active);
});
