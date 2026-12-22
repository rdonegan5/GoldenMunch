import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, save, putMenu, removeMenu } from '../src/store.js';

const fake = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('load: empty or broken storage gives a blank store', () => {
  const s = fake();
  assert.deepEqual(load(s), { menus: [], current: null, settings: {} });
  s.setItem('goldenmunch.v1', '{not json');
  assert.deepEqual(load(s).menus, []);
});

test('putMenu adds, then replaces by id; save and load round-trip', () => {
  const s = fake();
  let { data, id } = putMenu(load(s), { name: 'Lunch', items: [] }, 1);
  assert.equal(data.current, id);
  ({ data } = putMenu(data, { id, name: 'Lunch spot', items: [{ name: 'x' }] }, 2));
  assert.equal(data.menus.length, 1);
  assert.equal(data.menus[0].name, 'Lunch spot');
  assert.equal(data.menus[0].updated, 2);
  save(s, data);
  assert.deepEqual(load(s), data);
});

test('removeMenu moves current to the next menu', () => {
  let { data, id: a } = putMenu({ menus: [], current: null, settings: {} }, { name: 'A', items: [] });
  const r = putMenu(data, { name: 'B', items: [] });
  data = removeMenu(r.data, r.id);
  assert.equal(data.current, a);
  assert.equal(removeMenu(data, a).current, null);
});
