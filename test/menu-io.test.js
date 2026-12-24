// GoldenMunch's menu import / export: links, files, cleaning untrusted input, and merging an
// import into a saved menu as suggestions that never overwrite what the user typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLink, readMenu, encodeLink, encodeMenu, cleanMenu, suggestMerge, applySuggestions, findTarget, feeSuggestion, captureLabel } from '../src/menu-io.js';

const item = (name, price = null, kcal = null, extra = {}) => ({ name, price, kcal, protein: null, fibre: null, sugar: null, addedSugar: null, fat: null, ...extra });

test('export file and link both import back as the same menu', () => {
  const menu = { name: 'Taco Night', items: [item('Al Pastor Taco', 3.5, 250, { protein: 14 })], chain: 'x', id: 'm1', updated: 5 };
  const fromFile = readMenu(encodeMenu(menu));
  const fromLink = readLink(`#import=${encodeLink(menu)}`);
  assert.deepEqual(fromFile, fromLink);
  assert.deepEqual(fromFile.menu, { name: 'Taco Night', items: [item('Al Pastor Taco', 3.5, 250, { protein: 14 })] });
});

test('readLink ignores other hashes and reports damaged links', () => {
  assert.equal(readLink(''), null);
  assert.equal(readLink('#top'), null);
  assert.match(readLink('#import=@@@')?.error ?? 'null', /null|damaged/);
  assert.match(readLink('#import=bm90IGpzb24').error, /not JSON/);
});

test('readMenu rejects what is not a GoldenMunch menu', () => {
  assert.match(readMenu('nope').error, /not JSON/);
  assert.match(readMenu('{"format":"other","menu":{}}').error, /not a GoldenMunch/);
  assert.match(readMenu('{"format":"goldenmunch.menu","version":99,"menu":{}}').error, /newer/);
  assert.match(readMenu('{"format":"goldenmunch.menu","version":1,"menu":{"items":[]}}').error, /no items/);
});

test('cleanMenu keeps only known fields with the right types', () => {
  const dirty = {
    name: '  <b>Grill</b>  ',
    items: [
      { name: 'Burger', price: '9.99', kcal: -5, protein: 30, onclick: 'alert(1)', check: 'yes' },
      { name: '', price: 3 },
      null,
      { name: 'x'.repeat(500), price: 2, check: true },
    ],
    capture: { site: 'doordash', priceContext: 'bogus', capturedAt: 'yesterday', evil: 1 },
    fees: { delivery: 2.99, servicePct: 'lots', junk: 1 },
    __proto__: { polluted: true },
  };
  const m = cleanMenu(dirty);
  assert.equal(m.name, '<b>Grill</b>'); // kept as text; the app escapes it on display
  assert.equal(m.items.length, 2);
  assert.deepEqual(m.items[0], item('Burger', null, null, { protein: 30 }));
  assert.equal(m.items[1].name.length, 120);
  assert.equal(m.items[1].check, true);
  assert.equal(m.capture.priceContext, 'direct-site');
  assert.equal(m.capture.capturedAt, '');
  assert.equal(m.capture.evil, undefined);
  assert.deepEqual(m.fees, { delivery: 2.99 });
  assert.equal(m.polluted, undefined);
});

test('suggestMerge: fills empty values, offers price changes unticked, adds new items', () => {
  const mine = [item('Classic Smash Burger', 9.0, 780), item('Fries (Small)', null, 320), item('Side Salad', 3.49, null), item('Steak Bowl', 12.75, 810)];
  const page = [
    item('Classic Smash Burger', 9.49, 780),
    item('Fries (Small)', 2.99),
    item('Side Salad', 3.49, 150),
    item('Steak Bowl', 12.75, 810),
    item('The Veggie Burger', 8.49, 540, { check: true }),
  ];
  const { suggestions, same } = suggestMerge(mine, page);
  const byKind = Object.fromEntries(suggestions.map((s) => [s.kind + ':' + s.name, s]));
  assert.equal(same, 1); // Steak Bowl matches already
  assert.deepEqual(
    suggestions.map((s) => [s.kind, s.name, s.on]),
    [
      ['price-differs', 'Classic Smash Burger', false],
      ['fill-price', 'Fries (Small)', true],
      ['fill-kcal', 'Side Salad', true],
      ['add', 'The Veggie Burger', true],
    ],
  );
  assert.equal(byKind['price-differs:Classic Smash Burger'].from, 9.0);
  assert.equal(byKind['price-differs:Classic Smash Burger'].to, 9.49);

  // Apply the default ticks: the user's own $9.00 stays.
  const ticked = suggestions.filter((s) => s.on).map((s) => s.id);
  const out = applySuggestions(mine, suggestions, ticked);
  assert.equal(out[0].price, 9.0);
  assert.equal(out[1].price, 2.99);
  assert.equal(out[2].kcal, 150);
  assert.equal(out.length, 5);
  assert.equal(out[4].check, true);
  assert.equal(mine[1].price, null, 'the original list is not changed');

  // Only a ticked price-differs replaces a price.
  const all = applySuggestions(mine, suggestions, suggestions.map((s) => s.id));
  assert.equal(all[0].price, 9.49);
  // Nothing ticked: nothing changes.
  assert.deepEqual(applySuggestions(mine, suggestions, []), mine);
});

test('applySuggestions never overwrites a value filled in meanwhile', () => {
  const mine = [item('Fries', null)];
  const { suggestions } = suggestMerge(mine, [item('Fries', 2.99)]);
  mine[0].price = 2.5; // typed after the suggestion was made
  assert.equal(applySuggestions(mine, suggestions, suggestions.map((s) => s.id))[0].price, 2.5);
});

test('suggestMerge does not pair different items with similar names', () => {
  const { suggestions } = suggestMerge([item('Chicken Burrito', 10)], [item('Chicken Burrito Bowl', 11)]);
  assert.deepEqual(suggestions.map((s) => s.kind), ['add']);
});

test('findTarget: matching saved menu, then a chain, else a new menu', () => {
  const menus = [{ id: 'm1', name: 'Sunny Side Grill', items: [] }, { id: 'm2', name: 'Chipotle', chain: 'chipotle', items: [] }];
  const chains = [{ id: 'chipotle', name: 'Chipotle' }, { id: 'tacobell', name: 'Taco Bell' }, { id: 'mcdonalds', name: "McDonald's" }];
  assert.deepEqual(findTarget({ name: 'Sunny Side Grill', items: [] }, menus, chains), { kind: 'menu', id: 'm1' });
  assert.deepEqual(findTarget({ name: 'x', capture: { restaurant: 'Chipotle Mexican Grill' }, items: [] }, menus, chains), { kind: 'menu', id: 'm2' });
  assert.deepEqual(findTarget({ name: 'Taco Bell', items: [] }, menus, chains), { kind: 'chain', id: 'tacobell' });
  assert.deepEqual(findTarget({ name: "McDonald's", items: [] }, menus, chains), { kind: 'chain', id: 'mcdonalds' });
  assert.equal(findTarget({ name: 'Golden Dragon', items: [] }, menus, chains), null);
  // Two restaurants on the same delivery app are not the same restaurant.
  const dd = [{ id: 'm3', name: 'Pho King', capture: { site: 'doordash', host: 'doordash.com' }, items: [] }];
  assert.equal(findTarget({ name: 'Burger Barn', capture: { site: 'doordash', host: 'doordash.com' }, items: [] }, dd, []), null);
});

test('feeSuggestion maps page fees to delivery settings, ticked only when the user has none', () => {
  assert.deepEqual(feeSuggestion({ delivery: 2.99, servicePct: 15, taxPct: 8.25, smallOrder: 2 }, {}), { to: { fee: 2.99, servicePct: 15, taxPct: 8.25 }, on: true });
  assert.equal(feeSuggestion({ delivery: 1 }, { fee: 3 }).on, false);
  assert.equal(feeSuggestion({ service: 3 }, {}), null); // a flat service fee has no setting
  assert.equal(feeSuggestion(null, {}), null);
});

test('captureLabel says where and when the prices came from', () => {
  assert.equal(captureLabel({ site: 'doordash', capturedAt: '2026-12-23T12:00:00Z', priceContext: 'delivery-app' }), 'Prices captured from DoorDash on 2026-12-23 (delivery-app prices)');
  assert.equal(captureLabel(null), '');
});
