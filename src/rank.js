// GoldenMunch's ranking: pure functions, no DOM, unit-tested in test/rank.test.js.
// An item is { name, price, kcal, protein, fibre?, sugar?, addedSugar?, fat? } (price in dollars).

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// What you actually pay for one item ordered on its own.
// opts.delivery on: price + service fee (%) + tax (%) on the food, plus the flat delivery fee.
export function totalPrice(item, opts = {}) {
  const price = num(item.price);
  if (price === null || price <= 0) return null;
  if (!opts.delivery) return price;
  const tax = (num(opts.taxPct) ?? 0) / 100;
  const service = (num(opts.servicePct) ?? 0) / 100;
  const fee = num(opts.fee) ?? 0;
  return round2(price * (1 + tax + service) + fee);
}

const round2 = (x) => Math.round(x * 100) / 100;

// Rough "how filling" score from 0 to 100. A heuristic, not science: the Holt satiety index
// was measured for ~38 foods and can't be computed for a menu item. It rewards protein share
// of calories and fibre per 100 kcal, and marks down sugar and fat density.
// Returns { score, partial } (partial: some inputs were missing and were left out).
export function fillingScore(item) {
  const kcal = num(item.kcal);
  if (!kcal || kcal <= 0) return { score: null, partial: true };
  const parts = [];
  const protein = num(item.protein);
  if (protein !== null) parts.push([45, clamp01((protein * 4) / kcal / 0.35)]); // 35%+ of kcal from protein = full marks
  const fibre = num(item.fibre);
  if (fibre !== null) parts.push([25, clamp01((fibre / kcal) * 100 / 1.5)]); // 1.5 g per 100 kcal = full marks
  const sugar = num(item.addedSugar) ?? num(item.sugar);
  if (sugar !== null) parts.push([15, 1 - clamp01((sugar * 4) / kcal / 0.25)]); // 25%+ of kcal from sugar = zero
  const fat = num(item.fat);
  if (fat !== null) parts.push([15, 1 - clamp01(((fat * 9) / kcal - 0.3) / 0.35)]); // under 30% fat = full, 65%+ = zero
  if (!parts.length) return { score: null, partial: true };
  const weight = parts.reduce((s, [w]) => s + w, 0);
  const score = Math.round((parts.reduce((s, [w, v]) => s + w * v, 0) / weight) * 100);
  return { score, partial: parts.length < 4 };
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

// Percentile rank of each value among the values, 0 (worst) to 1 (best); ties share the average.
export function percentiles(values) {
  const n = values.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
    const p = (i + j) / 2 / (n - 1);
    for (let k = i; k <= j; k++) out[order[k][1]] = p;
    i = j + 1;
  }
  return out;
}

// Ranks a menu. opts:
//   blend      0 = all calories per $, 1 = all protein per $ (default 0.5)
//   minProtein grams per item (null = off), maxKcal (null = off)
//   delivery, fee, servicePct, taxPct  (see totalPrice)
// Returns { ranked, filtered, unpriced }:
//   ranked:   [{ item, index, total, kcalPerDollar, proteinPerDollar, score, filling }] best first
//   filtered: same shape plus `why`, items that missed a limit
//   unpriced: items with no price or no kcal (can't be ranked yet)
export function rankMenu(items, opts = {}) {
  const blend = clamp01(num(opts.blend) ?? 0.5);
  const minProtein = num(opts.minProtein);
  const maxKcal = num(opts.maxKcal);
  const rows = [];
  const filtered = [];
  const unpriced = [];
  items.forEach((item, index) => {
    const total = totalPrice(item, opts);
    const kcal = num(item.kcal);
    if (total === null || kcal === null) {
      unpriced.push({ item, index });
      return;
    }
    const protein = num(item.protein) ?? 0;
    const row = {
      item,
      index,
      total,
      kcalPerDollar: kcal / total,
      proteinPerDollar: protein / total,
      filling: fillingScore(item),
    };
    const why = [];
    if (minProtein !== null && protein < minProtein) why.push(`under ${minProtein} g protein`);
    if (maxKcal !== null && kcal > maxKcal) why.push(`over ${maxKcal} kcal`);
    if (why.length) filtered.push({ ...row, why: why.join(', ') });
    else rows.push(row);
  });
  const pk = percentiles(rows.map((r) => r.kcalPerDollar));
  const pp = percentiles(rows.map((r) => r.proteinPerDollar));
  rows.forEach((r, i) => {
    r.score = Math.round(((1 - blend) * pk[i] + blend * pp[i]) * 100);
  });
  // Best score first; ties go to the raw ratio the slider leans to, then to the cheaper item.
  rows.sort(
    (a, b) =>
      b.score - a.score ||
      (blend >= 0.5 ? b.proteinPerDollar - a.proteinPerDollar : b.kcalPerDollar - a.kcalPerDollar) ||
      a.total - b.total,
  );
  return { ranked: rows, filtered, unpriced };
}

// Reads a typed or pasted menu, one item per line:
//   "Big Mac, 5.99, 580, 25"   or   "Big Mac  $5.99  580 kcal  25g"   (tabs, commas, ; or | also work)
// The name is the text before the numbers; the numbers are price, kcal, protein, then optional
// fibre, sugar, fat. Lines with no name are skipped. Returns { items, skipped }.
export function parseMenu(text) {
  const items = [];
  let skipped = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    // Find where the numbers start: the first number-looking token after some name text.
    const m = line.match(/^(.*?[^\s,;|\t$])[\s,;|\t]+((?:\$?\s*-?\d[\d.,]*\s*(?:kcal|cal|calories|g|grams|\$)?[\s,;|\t]*)+)$/i);
    if (!m) {
      skipped++;
      continue;
    }
    const name = m[1].replace(/[\s,;|\t]+$/, '').trim();
    const nums = [...m[2].matchAll(/-?\d+(?:\.\d+)?/g)].map((x) => Number(x[0]));
    if (!name || /^[\s$\d.,]+$/.test(name) || nums.length === 0) {
      skipped++;
      continue;
    }
    const [price, kcal, protein, fibre, sugar, fat] = nums;
    items.push(clean({ name, price, kcal, protein, fibre, sugar, fat }));
  }
  return { items, skipped };
}

function clean(item) {
  const out = { name: item.name };
  for (const k of ['price', 'kcal', 'protein', 'fibre', 'sugar', 'addedSugar', 'fat']) {
    const v = num(item[k]);
    out[k] = v === null ? null : v;
  }
  return out;
}

// A copy of a chain from data/chains.json as an editable menu (prices left empty: they vary by place).
export function menuFromChain(chain) {
  return {
    name: chain.name,
    chain: chain.id,
    source: { title: chain.sourceTitle, url: chain.source, checked: chain.checked },
    items: chain.items.map((it) => clean({ ...it, price: null })),
  };
}
