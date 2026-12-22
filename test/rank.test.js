import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { totalPrice, fillingScore, percentiles, rankMenu, parseMenu, menuFromChain } from '../src/rank.js';

const menu = [
  { name: 'Cheap fries', price: 2, kcal: 400, protein: 4 }, // 200 kcal/$, 2 g/$
  { name: 'Chicken bowl', price: 10, kcal: 650, protein: 50 }, // 65 kcal/$, 5 g/$
  { name: 'Burger', price: 5, kcal: 500, protein: 25 }, // 100 kcal/$, 5 g/$
  { name: 'No price', price: null, kcal: 300, protein: 10 },
];

test('totalPrice: plain price, or price plus tax, service and the delivery fee', () => {
  assert.equal(totalPrice({ price: 10 }), 10);
  assert.equal(totalPrice({ price: 10 }, { delivery: false, fee: 3 }), 10);
  assert.equal(totalPrice({ price: 10 }, { delivery: true, fee: 3, taxPct: 8, servicePct: 15 }), 15.3);
  assert.equal(totalPrice({ price: null }), null);
  assert.equal(totalPrice({ price: 0 }), null);
});

test('percentiles: 0 worst to 1 best, ties share a rank', () => {
  assert.deepEqual(percentiles([]), []);
  assert.deepEqual(percentiles([7]), [1]);
  assert.deepEqual(percentiles([3, 1, 2]), [1, 0, 0.5]);
  assert.deepEqual(percentiles([5, 5, 1]), [0.75, 0.75, 0]);
});

test('rankMenu: slider at 0 ranks by calories per dollar', () => {
  const { ranked, unpriced } = rankMenu(menu, { blend: 0 });
  assert.deepEqual(ranked.map((r) => r.item.name), ['Cheap fries', 'Burger', 'Chicken bowl']);
  assert.deepEqual(unpriced.map((u) => u.item.name), ['No price']);
  assert.equal(ranked[0].kcalPerDollar, 200);
  assert.equal(ranked[0].score, 100);
});

test('rankMenu: slider at 1 ranks by protein per dollar (tie broken by protein/$ then price)', () => {
  const { ranked } = rankMenu(menu, { blend: 1 });
  // Bowl and burger tie on 5 g/$; the cheaper burger wins the tie.
  assert.deepEqual(ranked.map((r) => r.item.name), ['Burger', 'Chicken bowl', 'Cheap fries']);
});

test('rankMenu: the middle of the slider blends both ranks', () => {
  const { ranked } = rankMenu(menu, { blend: 0.5 });
  assert.equal(ranked[0].item.name, 'Burger'); // good at both
  assert.equal(ranked[0].score, 63); // half of 0.5 (kcal/$) + half of 0.75 (protein/$, tied with the bowl)
});

test('rankMenu: min protein and max calories move items to filtered, with the reason', () => {
  const { ranked, filtered } = rankMenu(menu, { minProtein: 20, maxKcal: 600 });
  assert.deepEqual(ranked.map((r) => r.item.name), ['Burger']);
  const why = Object.fromEntries(filtered.map((f) => [f.item.name, f.why]));
  assert.equal(why['Cheap fries'], 'under 20 g protein');
  assert.equal(why['Chicken bowl'], 'over 600 kcal');
});

test('rankMenu: a delivery fee favours bigger orders', () => {
  const items = [
    { name: 'Taco', price: 1.5, kcal: 170, protein: 7 }, // 113 kcal/$ in store
    { name: 'Burrito', price: 9, kcal: 975, protein: 58 }, // 108 kcal/$ in store
  ];
  assert.equal(rankMenu(items, { blend: 0 }).ranked[0].item.name, 'Taco');
  const delivered = rankMenu(items, { blend: 0, delivery: true, fee: 4 });
  assert.equal(delivered.ranked[0].item.name, 'Burrito');
  assert.equal(delivered.ranked[0].total, 13);
});

test('fillingScore: lean protein and fibre beat sugar and fat; missing inputs are flagged', () => {
  const grilled = fillingScore({ kcal: 130, protein: 25, fibre: 0, sugar: 1, fat: 3 });
  const cookie = fillingScore({ kcal: 210, protein: 2, fibre: 0, sugar: 18, fat: 10 });
  const beans = fillingScore({ kcal: 360, protein: 13, fibre: 8, sugar: 3, fat: 10 });
  assert.ok(grilled.score > beans.score && beans.score > cookie.score, `${grilled.score} ${beans.score} ${cookie.score}`);
  assert.equal(grilled.partial, false);
  assert.ok(grilled.score <= 100 && cookie.score >= 0);
  const partial = fillingScore({ kcal: 500, protein: 25 });
  assert.equal(partial.partial, true);
  assert.equal(partial.score, 57); // only the protein part counts: 25 g × 4 / 500 kcal = 20% of kcal, 20/35 → 57
  assert.deepEqual(fillingScore({ kcal: 0, protein: 5 }), { score: null, partial: true });
});

test('fillingScore uses added sugar when the chain lists it', () => {
  const total = fillingScore({ kcal: 400, protein: 20, fibre: 4, sugar: 20, fat: 10 });
  const added = fillingScore({ kcal: 400, protein: 20, fibre: 4, sugar: 20, addedSugar: 2, fat: 10 });
  assert.ok(added.score > total.score);
});

test('parseMenu: commas, tabs, $ and units; name may start with a number', () => {
  const { items, skipped } = parseMenu(
    [
      'Big Mac, 5.99, 580, 25',
      'Quarter Pounder\t$6.49\t520 kcal\t30g',
      '6" Steak Philly | 7.49 | 510 | 28 | 2 | 5 | 25',
      '# a comment',
      '',
      'just words',
      'Fries 2.79 320',
    ].join('\n'),
  );
  assert.equal(skipped, 1);
  assert.deepEqual(items[0], { name: 'Big Mac', price: 5.99, kcal: 580, protein: 25, fibre: null, sugar: null, addedSugar: null, fat: null });
  assert.equal(items[1].name, 'Quarter Pounder');
  assert.equal(items[1].price, 6.49);
  assert.equal(items[1].protein, 30);
  assert.deepEqual([items[2].name, items[2].fibre, items[2].sugar, items[2].fat], ['6" Steak Philly', 2, 5, 25]);
  assert.deepEqual([items[3].name, items[3].kcal, items[3].protein], ['Fries', 320, null]);
});

test('chain data: every chain has a source, a date and complete numbers', () => {
  const { chains } = JSON.parse(readFileSync(new URL('../data/chains.json', import.meta.url), 'utf8'));
  assert.ok(chains.length >= 3 && chains.length <= 5);
  for (const c of chains) {
    assert.match(c.source, /^https:\/\//, c.id);
    assert.match(c.checked, /^\d{4}-\d{2}-\d{2}$/, c.id);
    for (const it of c.items) {
      for (const k of ['kcal', 'protein', 'fibre', 'sugar', 'fat']) assert.equal(typeof it[k], 'number', `${c.id} ${it.name} ${k}`);
      assert.equal('price' in it, false, `${c.id} ${it.name}: prices vary by place, leave them out`);
    }
    const m = menuFromChain(c);
    assert.equal(m.items.length, c.items.length);
    assert.ok(m.items.every((i) => i.price === null));
    assert.equal(m.source.checked, c.checked);
  }
});
