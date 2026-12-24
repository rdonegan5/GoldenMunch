// Menus in and out of GoldenMunch: the #import= link and JSON files (from the GoldenMunch Reader
// extension, or exported here), checked and cleaned, and merged into a saved menu as
// suggestions. Pure functions, unit-tested in test/menu-io.test.js.
//
// File / link format: { format: 'goldenmunch.menu', version: 1, menu: { name, items[], capture?, fees? } }

export const FORMAT = 'goldenmunch.menu';
export const VERSION = 1;
const MAX_ITEMS = 400;
const NUM_KEYS = ['price', 'kcal', 'protein', 'fibre', 'sugar', 'addedSugar', 'fat'];
const CONTEXTS = ['delivery-app', 'pickup', 'in-store', 'direct-site'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100000 ? v : null);
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// ---------- encode / decode ----------

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export const encodeMenu = (menu) => JSON.stringify({ format: FORMAT, version: VERSION, menu: cleanMenu(menu) }, null, 2);
export const encodeLink = (menu) => toBase64Url(JSON.stringify({ format: FORMAT, version: VERSION, menu: cleanMenu(menu) }));

// Reads a file's text or a parsed object. Returns { menu } or { error }.
export function readMenu(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return { error: 'That file is not JSON.' };
    }
  }
  if (!data || typeof data !== 'object') return { error: 'No menu in that file.' };
  if (data.format && data.format !== FORMAT) return { error: 'That is not a GoldenMunch menu.' };
  if (data.version && data.version > VERSION) return { error: 'That menu was made by a newer GoldenMunch: reload the page.' };
  const menu = cleanMenu(data.menu ?? data);
  if (!menu.items.length) return { error: 'That menu has no items.' };
  return { menu };
}

// Reads location.hash: '#import=<base64url>'. Returns null (no import), { menu } or { error }.
export function readLink(hash) {
  const m = String(hash || '').match(/^#?import=([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try {
    return readMenu(fromBase64Url(m[1]));
  } catch {
    return { error: 'That GoldenMunch link is damaged.' };
  }
}

// Keeps only known fields with the right types (an import is untrusted input).
export function cleanMenu(menu) {
  const m = menu && typeof menu === 'object' ? menu : {};
  const items = (Array.isArray(m.items) ? m.items : [])
    .slice(0, MAX_ITEMS)
    .map((it) => {
      if (!it || typeof it !== 'object') return null;
      const name = text(it.name, 120);
      if (!name) return null;
      const out = { name };
      for (const k of NUM_KEYS) out[k] = num(it[k]);
      if (it.check === true) out.check = true;
      return out;
    })
    .filter(Boolean);
  const out = { name: text(m.name, 80) || 'Imported menu', items };
  const c = m.capture;
  if (c && typeof c === 'object') {
    out.capture = {
      site: text(c.site, 20),
      host: text(c.host, 100),
      restaurant: text(c.restaurant, 80),
      capturedAt: /^\d{4}-\d\d-\d\d/.test(c.capturedAt || '') ? text(c.capturedAt, 30) : '',
      priceContext: CONTEXTS.includes(c.priceContext) ? c.priceContext : 'direct-site',
      method: text(c.method, 20),
      model: text(c.model, 60) || null,
    };
  }
  const f = m.fees;
  if (f && typeof f === 'object') {
    const fees = {};
    for (const k of ['delivery', 'service', 'smallOrder', 'servicePct', 'taxPct']) if (num(f[k]) !== null) fees[k] = num(f[k]);
    if (Object.keys(fees).length) out.fees = fees;
  }
  return out;
}

// ---------- matching ----------

export const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function nameSimilarity(a, b) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = new Set(x.split(' '));
  const B = new Set(y.split(' '));
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both);
}

const SAME_ITEM = 0.8;

// Restaurant names: like nameSimilarity, but "Chipotle" also matches "Chipotle Mexican Grill".
function restaurantSimilarity(a, b) {
  const sc = nameSimilarity(a, b);
  const x = normName(a).split(' ').filter(Boolean);
  const y = normName(b).split(' ').filter(Boolean);
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const inside = short.length && short.join('').length >= 4 && short.every((t) => long.includes(t));
  return Math.max(sc, inside ? 0.8 : 0);
}

// The saved menu (or chain) this import most likely belongs to: { kind: 'menu'|'chain', id } or null.
export function findTarget(menu, menus = [], chains = []) {
  const want = menu.capture?.restaurant || menu.name;
  let best = null;
  let bestScore = 0.6;
  for (const m of menus) {
    // Same restaurant website (not the same delivery app: that hosts thousands of restaurants).
    const sameSite = m.capture?.site === 'direct' && menu.capture?.site === 'direct' && m.capture.host && m.capture.host === menu.capture.host;
    const sc = Math.max(restaurantSimilarity(want, m.name), restaurantSimilarity(want, m.capture?.restaurant), sameSite ? 0.7 : 0);
    if (sc > bestScore) [best, bestScore] = [{ kind: 'menu', id: m.id }, sc];
  }
  for (const c of chains) {
    const sc = restaurantSimilarity(want, c.name);
    // A saved copy of the chain wins over a fresh one.
    if (sc > bestScore && !menus.some((m) => m.chain === c.id)) [best, bestScore] = [{ kind: 'chain', id: c.id }, sc];
  }
  return best;
}

// ---------- suggestions ----------

// What importing `incoming` items into `existing` items would do, as a list of suggestions.
// Nothing here changes a value the user already has unless they tick it:
//   add          a new item                                    (ticked)
//   fill-price   the user's item has no price; the page has one (ticked)
//   fill-kcal    the user's item has no kcal; the page shows it (ticked)
//   price-differs the user's price differs from the page's      (NOT ticked: it would overwrite)
// Each: { id, kind, on, index?, item?, from?, to, name }
export function suggestMerge(existing, incoming) {
  const out = [];
  const used = new Set();
  let same = 0;
  incoming.forEach((inc, n) => {
    let index = -1;
    let score = SAME_ITEM - 1e-9;
    existing.forEach((ex, i) => {
      if (used.has(i)) return;
      const sc = nameSimilarity(ex.name, inc.name);
      if (sc > score) [index, score] = [i, sc];
    });
    if (index < 0) {
      out.push({ id: `add-${n}`, kind: 'add', on: true, item: inc, to: inc.price, name: inc.name });
      return;
    }
    used.add(index);
    const ex = existing[index];
    const base = { index, name: ex.name };
    let changed = false;
    if (num(inc.price) !== null) {
      if (num(ex.price) === null) {
        out.push({ ...base, id: `price-${n}`, kind: 'fill-price', on: true, to: inc.price });
        changed = true;
      } else if (Math.abs(ex.price - inc.price) >= 0.005) {
        out.push({ ...base, id: `differs-${n}`, kind: 'price-differs', on: false, from: ex.price, to: inc.price });
        changed = true;
      }
    }
    if (num(inc.kcal) !== null && num(ex.kcal) === null) {
      out.push({ ...base, id: `kcal-${n}`, kind: 'fill-kcal', on: true, to: inc.kcal });
      changed = true;
    }
    if (!changed) same++;
  });
  return { suggestions: out, same };
}

// Applies the ticked suggestions (ids in `accepted`) to a copy of `existing`. Fill-ins only
// ever fill an empty value; only a ticked price-differs replaces a price.
export function applySuggestions(existing, suggestions, accepted) {
  const ok = new Set(accepted);
  const items = existing.map((it) => ({ ...it }));
  for (const s of suggestions) {
    if (!ok.has(s.id)) continue;
    if (s.kind === 'add') items.push({ ...s.item });
    else if (s.kind === 'fill-price' && num(items[s.index].price) === null) items[s.index].price = s.to;
    else if (s.kind === 'fill-kcal' && num(items[s.index].kcal) === null) items[s.index].kcal = s.to;
    else if (s.kind === 'price-differs') {
      items[s.index].price = s.to;
      delete items[s.index].check;
    }
  }
  return items;
}

// Fees the page showed, as GoldenMunch's delivery settings ({ fee?, servicePct?, taxPct? }),
// or null. `on`: tick it by default only if the user hasn't set fees of their own.
export function feeSuggestion(fees, settings = {}) {
  if (!fees) return null;
  const to = {};
  if (num(fees.delivery) !== null) to.fee = fees.delivery;
  if (num(fees.servicePct) !== null) to.servicePct = fees.servicePct;
  if (num(fees.taxPct) !== null) to.taxPct = fees.taxPct;
  if (!Object.keys(to).length) return null;
  const own = ['fee', 'servicePct', 'taxPct'].some((k) => settings[k] != null && settings[k] !== 0);
  return { to, on: !own };
}

const SITE_NAMES = { doordash: 'DoorDash', grubhub: 'Grubhub', ubereats: 'Uber Eats', toast: 'Toast', direct: 'the restaurant site' };
const CONTEXT_NAMES = { 'delivery-app': 'delivery-app prices', pickup: 'pickup prices', 'in-store': 'in-store prices', 'direct-site': 'restaurant-site prices' };

// "Prices captured from DoorDash on 2026-12-23 (delivery-app prices)"
export function captureLabel(capture) {
  if (!capture) return '';
  const where = SITE_NAMES[capture.site] || capture.host || 'a web page';
  const when = capture.capturedAt ? ` on ${capture.capturedAt.slice(0, 10)}` : '';
  return `Prices captured from ${where}${when} (${CONTEXT_NAMES[capture.priceContext] || 'prices'})`;
}
