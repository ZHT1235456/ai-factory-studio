import test from 'node:test';
import assert from 'node:assert/strict';
import { Factory } from '../simulation-core/engine';
import { layoutContext, contextFields } from '../simulation-core/layoutContext';
import { families, auditFamilies, familyFor, familyProject } from '../simulation-core/layoutFamilies';
import { compileLayout } from '../simulation-core/layout';
import { layoutTrajectory } from '../simulation-core/data';

test('training, validation, test and external audit contain different directed layout families', () => {
  const all = [...Object.values(families).flat(), ...auditFamilies];
  assert.equal(new Set(all).size, all.length);
  const signatures = new Set();
  for (const family of all) {
    const p = familyProject(family, 7912),
      f = new Factory(p),
      c = layoutContext(p, f.layout);
    assert.deepEqual(f.layout.issues, [], family);
    const signature = JSON.stringify(c.slice(44, 165));
    assert.ok(!signatures.has(signature), family);
    signatures.add(signature);
    for (let i = 0; i < 40; i++) {
      f.step();
      f.check();
    }
    assert.ok(f.state.good > 0, family);
    for (const d of f.nodes.filter((d) => d.kind === 'transfer' || d.kind === 'cnc'))
      assert.ok(f.state.units[d.id].completed > 0, family + '/' + d.id);
  }
  for (let i = 0; i < 600; i++) {
    const { family, split } = familyFor(i);
    assert.ok((families[split] as readonly string[]).includes(family));
  }
});

test('layout encoding follows directed connections, docks and routes independently of names and enumeration', () => {
  const p = familyProject('parallel-cnc', 7912);
  const encode = (p: typeof original) => layoutContext(p, compileLayout(p));
  const original = structuredClone(p);
  const ref = encode(p);
  assert.equal(ref.length, contextFields.length);
  assert.equal(ref[contextFields.indexOf('robot:count')], 0);
  assert.equal(ref[contextFields.indexOf('conveyor>cnc')], 2);
  const rename = new Map(p.devices.map((d, i) => [d.id, 'item-' + i]));
  p.devices.reverse().forEach((d) => {
    d.id = rename.get(d.id)!;
    d.name = 'renamed';
  });
  p.links = p.links.reverse().map(([a, b]) => [rename.get(a)!, rename.get(b)!]);
  assert.deepEqual(encode(p), ref);
  p.links.pop();
  assert.notDeepEqual(encode(p), ref);
  const broken = encode(familyProject('parallel-cnc', 7912, true));
  assert.ok(broken[contextFields.indexOf('blocked_links')] > ref[contextFields.indexOf('blocked_links')]);
  const cart = familyProject('cart-qc', 7912);
  const before = encode(cart);
  cart.devices.find((d) => d.kind === 'agv')!.route.at(-1)![1] += 1;
  assert.notEqual(
    encode(cart)[contextFields.indexOf('cart_route_m')],
    before[contextFields.indexOf('cart_route_m')],
  );
});
test('custom trajectories include the same pre-simulation context used in the desktop', () => {
  const p = familyProject('belt', 42),
    f = new Factory(p);
  const rows = [...layoutTrajectory(609, 7, 4, p)];
  assert.equal(rows[0].dataset_version, 3);
  assert.equal(rows[0].split_protocol, 'within-project');
  assert.ok(
    rows.every((r) => JSON.stringify(r.layout_context) === JSON.stringify(layoutContext(p, f.layout))),
  );
  assert.deepEqual(rows[0].next_observation, rows[1].observation);
});
