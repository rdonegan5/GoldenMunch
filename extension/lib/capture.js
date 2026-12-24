// GoldenMunch Reader: turns what a food page shows into a GoldenMunch menu.
// Pure functions, no browser APIs, so Node's test runner covers them (test/capture.test.js).
//
//   page text (+ optional model reply)  ->  Capture  ->  GoldenMunch menu  ->  #import= hand-off
//
// The page text is the source of truth: a price the model reports that does not appear in the
// text gets flagged "check", and items found by the rules parser fill in what the model missed.

export const HANDOFF_FORMAT = 'goldenmunch.menu';
export const HANDOFF_VERSION = 1;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round2 = (x) => Math.round(x * 100) / 100;

// ---------- sites ----------

const SITES = [
  ['doordash', /(^|\.)doordash\.com$/],
  ['grubhub', /(^|\.)(grubhub|seamless)\.com$/],
  ['ubereats', /(^|\.)(ubereats|postmates)\.com$/],
  ['toast', /(^|\.)toasttab\.com$/],
];
const DELIVERY_APPS = new Set(['doordash', 'grubhub', 'ubereats']);
export const SITE_NAMES = { doordash: 'DoorDash', grubhub: 'Grubhub', ubereats: 'Uber Eats', toast: 'Toast', direct: 'the restaurant site' };
export const PRICE_CONTEXTS = ['delivery-app', 'pickup', 'in-store', 'direct-site'];

export function siteOf(host) {
  const h = String(host || '').toLowerCase();
  for (const [id, re] of SITES) if (re.test(h)) return id;
  return 'direct';
}

// Delivery apps mark prices up, so a capture says which kind of price it holds.
export const priceContextOf = (site) => (DELIVERY_APPS.has(site) ? 'delivery-app' : 'direct-site');

// Sites whose terms are known to ban scraping (read through summaries only; not legal advice).
export const termsWarning = (site) => DELIVERY_APPS.has(site);

// ---------- privacy ----------

// Pages never read, even on a click: checkout, cart, account, orders, payment, sign-in, address.
const DENY_PATH = /\/(checkout|cart|basket|account|accounts|my-?account|orders|order-history|my-orders|order-status|track|payment|payments|billing|wallet|login|log-in|signin|sign-in|signup|sign-up|register|profile|settings|addresses|address|receipt|receipts|consumer\/edit_profile)(\/|$|\?|#)/i;
const DENY_HOST = /^(accounts\.|login\.|auth\.|pay\.|checkout\.|mail\.)|(^|\.)(google\.com|chromewebstore\.google\.com|microsoftedge\.microsoft\.com)$/i;

export function isDeniedUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  if (DENY_HOST.test(u.hostname)) return true;
  return DENY_PATH.test(u.pathname + '/');
}

// Strips personal details before the text goes anywhere (even the local model): e-mail, phone,
// long card-like numbers, street addresses, and "Deliver to ..." / "Hi, Name" lines.
const PERSONAL_LINE = /^\s*(deliver(ing)? to|delivery address|your address|ship to|hi,|hello,|signed in as|welcome back|account|my account)\b/i;
export function redact(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter((line) => !PERSONAL_LINE.test(line))
    .join('\n')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/\b\d{1,6}\s+(?:[A-Za-z0-9.']+\s){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Ct|Court|Pl|Place|Pkwy|Parkway|Hwy|Highway|Ter|Terrace|Cir|Circle)\b\.?(?:,?\s*(?:Apt|Suite|Unit|#)\s*\w+)?/g, '[address]');
}

// ---------- prices in text ----------

const PRICE_TOKEN = /(?:US\$|C\$|A\$|\$|£|€)\s?(\d{1,4}(?:[.,]\d{2})?)(?!\d)/g;
const toNumber = (s) => Number(String(s).replace(',', '.'));

export function pricesIn(line) {
  return [...String(line).matchAll(PRICE_TOKEN)].map((m) => ({ value: toNumber(m[1]), index: m.index, length: m[0].length }));
}

// Every price written in the text, in cents (to check model output against).
export function priceSet(text) {
  return new Set(pricesIn(text).map((p) => Math.round(p.value * 100)));
}

const CHECKOUT_WORDS = /\b(place (your )?order|payment method|card number|billing address|order summary|checkout)\b/i;

// Does this page look like a menu? Auto-read only goes ahead when it does.
export function looksLikeMenu(text) {
  const t = String(text || '');
  const prices = pricesIn(t).length;
  if (CHECKOUT_WORDS.test(t) && prices < 12) return { ok: false, prices, reason: 'looks like a checkout page' };
  if (prices < 3) return { ok: false, prices, reason: 'fewer than 3 prices on the page' };
  return { ok: true, prices, reason: '' };
}

// ---------- rules parser (works with no model at all) ----------

const KCAL = /(\d{2,4})\s*(?:[-–]\s*(\d{2,4})\s*)?(?:kcal|cals?|calories)\b\.?/i;
const FEE_LINE = /\b(fee|fees|tax|taxes|tip|subtotal|total|minimum|min\.? order|promo|discount|save|off|credit|reward|spend|budget)\b/i;
const NOISE_LINE = /^(popular|most (ordered|liked|popular)|#\d+ most|sold out|unavailable|new|spicy|vegan|vegetarian|gluten[- ]free|add|add to (cart|order)|customize|featured|picked for you|reviews?|ratings?|\d+% \(\d+\)|\d+(\.\d)? ?★?|★+)$/i;
const SIZE_WORD = /^(?:(?:small|medium|large|regular|reg|sm|md|lg|xl|kids?|single|double|triple|half|whole|cup|bowl|personal|family|mini|jumbo|snack|meal|combo|ala carte|à la carte)|\d+\s?(?:oz|fl ?oz|pc|pcs|piece|pieces|ct|count|inch|in|"|lb|g|ml|l))\b/i;

const cleanName = (s) =>
  String(s)
    .replace(KCAL, '')
    .replace(/^[\s•·|*\-–:#]+|[\s•·|*\-–:,]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

const nameLike = (line) => {
  const t = cleanName(line);
  if (t.length < 2 || t.length > 60 || !/[a-z]/i.test(t)) return false;
  if (NOISE_LINE.test(t) || FEE_LINE.test(t) || KCAL.test(line) && cleanName(line).length < 3) return false;
  if (pricesIn(line).length) return false;
  if (t.split(/\s+/).length > 8) return false;
  if (/[.!?]$/.test(t) && t.split(/\s+/).length > 4) return false; // a sentence: a description
  return true;
};

const SMALL_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'with', 'or', 'in', 'on', 'n', '&', 'w/', 'de', 'la', 'al']);
const titleCase = (line) => {
  const words = cleanName(line).split(/\s+/).filter((w) => /[a-z]/i.test(w) && !SMALL_WORDS.has(w.toLowerCase()));
  return words.length > 0 && words.every((w) => /^[^a-z]*[A-Z0-9]/.test(w));
};

const kcalIn = (line) => {
  const m = String(line).match(KCAL);
  if (!m || m[2]) return null; // a range ("450-780 Cal") depends on choices: leave it empty
  return Number(m[1]);
};

function parseFees(lines) {
  const fees = {};
  const money = (re) => {
    for (const l of lines) {
      const m = l.match(re);
      if (m) return toNumber(m[1]);
    }
    return null;
  };
  const delivery = money(/delivery fee[^$£€\d]{0,20}[$£€]\s?(\d{1,3}(?:[.,]\d{2})?)/i) ?? money(/[$£€]\s?(\d{1,3}(?:[.,]\d{2})?)\s*delivery fee/i);
  if (delivery !== null) fees.delivery = delivery;
  if (lines.some((l) => /\b(free delivery|\$0(\.00)? delivery fee)\b/i.test(l)) && fees.delivery == null) fees.delivery = 0;
  const servicePct = money(/service fee[^%\d]{0,20}(\d{1,2}(?:\.\d+)?)\s*%/i);
  if (servicePct !== null) fees.servicePct = servicePct;
  else {
    const service = money(/service fee[^$£€\d]{0,20}[$£€]\s?(\d{1,3}(?:[.,]\d{2})?)/i);
    if (service !== null) fees.service = service;
  }
  const smallOrder = money(/small order fee[^$£€\d]{0,20}[$£€]\s?(\d{1,3}(?:[.,]\d{2})?)/i);
  if (smallOrder !== null) fees.smallOrder = smallOrder;
  const taxPct = money(/\btax(?:es)?\b[^%\d]{0,20}(\d{1,2}(?:\.\d+)?)\s*%/i);
  if (taxPct !== null) fees.taxPct = taxPct;
  return Object.keys(fees).length ? fees : null;
}

// Reads menu items from page text (innerText). Handles the common layouts:
//   "Chicken Burrito $10.95"            name and price on one line
//   "Chicken Burrito\nRice, beans...\n$10.95\n650 Cal"   price on its own line, name above it
//   "Small $3.99  Large $5.49"           sizes of the item named above
// Returns { items: [{ name, price, size?, kcal?, confidence, sourceText, note? }], fees }.
export function parseMenuText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const items = [];
  let boundary = -1; // last line that held a price: names are never looked up past it
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prices = pricesIn(line);
    if (!prices.length) continue;
    if (FEE_LINE.test(line)) {
      boundary = i;
      continue;
    }
    // Split the line into (label, price) segments.
    const segs = prices.map((p, k) => {
      const start = k === 0 ? 0 : prices[k - 1].index + prices[k - 1].length;
      return { label: cleanName(line.slice(start, p.index)), price: p.value };
    });
    // Look back for a name above this line (not past the previous item). Names tend to be Title
    // Case with no commas; descriptions don't. Ties go to the nearest line.
    let nameIdx = -1;
    let best = -1;
    for (let j = i - 1; j > boundary && j >= i - 4; j--) {
      if (!nameLike(lines[j])) continue;
      const score = (titleCase(lines[j]) ? 2 : 0) + (lines[j].includes(',') ? 0 : 1);
      if (score > best) {
        best = score;
        nameIdx = j;
      }
    }
    // kcal: on the price line itself, else near the item (from its name down to the next item).
    let kcal = kcalIn(line);
    for (let j = nameIdx >= 0 ? nameIdx : i + 1; kcal === null && j < Math.min(lines.length, i + 3); j++) {
      if (j > i && (pricesIn(lines[j]).length || nameLike(lines[j]))) break;
      kcal = kcalIn(lines[j]);
    }
    const above = nameIdx >= 0 ? cleanName(lines[nameIdx]) : '';
    const sourceText = lines.slice(nameIdx >= 0 ? nameIdx : i, i + 1).join(' / ').slice(0, 200);
    const labelled = segs.filter((s) => s.label);
    const from = /\bfrom\s*$/i.test(line.slice(0, prices[0].index));
    const inlineName = segs[0].label.replace(/\bfrom$/i, '').trim();
    if (segs.length > 1 && labelled.length === segs.length && labelled.every((s) => SIZE_WORD.test(s.label)) && above) {
      for (const s of segs) items.push({ name: above, size: s.label, price: s.price, kcal: null, confidence: 0.6, sourceText });
    } else if (segs.length > 1 && !labelled.length && above) {
      // "$12.99 $10.99": a sale or a range. Take the last one, flag it.
      items.push({ name: above, price: segs[segs.length - 1].price, kcal, confidence: 0.4, sourceText, note: 'two prices: was/now or a range?' });
    } else if (inlineName.length >= 2 && /[a-z]/i.test(inlineName) && !SIZE_WORD.test(inlineName)) {
      items.push({
        name: inlineName,
        price: segs[0].price,
        kcal,
        confidence: from ? 0.4 : 0.7,
        sourceText: line.slice(0, 200),
        ...(from ? { note: '"from" price: depends on options' } : {}),
      });
    } else if (above) {
      const size = segs[0].label && SIZE_WORD.test(segs[0].label) ? segs[0].label : undefined;
      const from = /\bfrom\b/i.test(line);
      items.push({
        name: above,
        ...(size ? { size } : {}),
        price: segs[0].price,
        kcal,
        confidence: from ? 0.4 : 0.7,
        sourceText,
        ...(from ? { note: '"from" price: depends on options' } : {}),
      });
    }
    boundary = i;
  }
  return { items: dedupe(items.filter((it) => it.name && it.price > 0 && it.price < 1000)), fees: parseFees(lines) };
}

// ---------- names ----------

export const normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// 0..1: how alike two item names are (token overlap, 1 = same words).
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

const itemKey = (it) => `${normName(it.name)}|${normName(it.size)}`;

function dedupe(items) {
  const seen = new Map();
  for (const it of items) {
    const k = itemKey(it);
    const prev = seen.get(k);
    if (!prev || (it.confidence ?? 0) > (prev.confidence ?? 0)) seen.set(k, it);
  }
  return [...seen.values()];
}

// ---------- model ----------

// JSON schema for Ollama's structured output (format).
export const MODEL_SCHEMA = {
  type: 'object',
  properties: {
    restaurant: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          price: { type: 'number' },
          size: { type: 'string' },
          kcal: { type: 'number' },
        },
        required: ['name', 'price'],
      },
    },
    fees: {
      type: 'object',
      properties: {
        delivery: { type: 'number' },
        service: { type: 'number' },
        servicePct: { type: 'number' },
        smallOrder: { type: 'number' },
        taxPct: { type: 'number' },
      },
    },
  },
  required: ['items'],
};

export function buildPrompt(text, { hasImage = false, maxChars = 12000 } = {}) {
  const body = String(text || '').slice(0, maxChars);
  return [
    'You read restaurant menus. Extract every food or drink item that has a price.',
    hasImage
      ? 'You get the page text below and a screenshot of what is on screen. The TEXT is the source of truth for names and prices; use the screenshot only to see which price belongs to which item or size.'
      : 'You get the page text below.',
    'Rules: copy names and prices exactly as written; one entry per size when sizes have their own prices (put the size in "size");',
    'skip fees, taxes, tips, promotions, struck-through old prices and anything without a price; kcal only if the page shows a single number for the item.',
    'Put delivery fee, service fee (as servicePct if it is a percent), small order fee and tax percent in "fees" only if the page states them.',
    'Answer with JSON only: {"restaurant": string, "items": [{"name", "price", "size"?, "kcal"?}], "fees": {...}}.',
    '',
    'PAGE TEXT:',
    body,
  ].join('\n');
}

// Reads a model reply: plain JSON, JSON in a ``` fence, or JSON with words around it.
export function parseModelReply(reply) {
  const s = String(reply ?? '').trim();
  const tryParse = (t) => {
    try {
      const v = JSON.parse(t);
      return v && typeof v === 'object' ? v : null;
    } catch {
      return null;
    }
  };
  let v = tryParse(s);
  if (!v) {
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) v = tryParse(fence[1]);
  }
  if (!v) {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a >= 0 && b > a) v = tryParse(s.slice(a, b + 1));
  }
  if (Array.isArray(v)) v = { items: v };
  if (!v || !Array.isArray(v.items)) return null;
  return v;
}

const asPrice = (v) => {
  if (typeof v === 'string') v = toNumber(v.replace(/[^\d.,]/g, ''));
  v = num(v);
  return v !== null && v > 0 && v < 1000 ? round2(v) : null;
};
const asKcal = (v) => {
  if (typeof v === 'string') v = Number(v.replace(/[^\d.]/g, ''));
  v = num(v);
  return v !== null && v > 0 && v < 10000 ? Math.round(v) : null;
};
const asText = (v, max = 80) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Checks the model's items against the page text: a price that isn't written on the page is a
// probable misread (flagged "check"); a name with none of its words on the page is dropped.
export function verifyAgainstText(modelItems, text) {
  const cents = priceSet(text);
  const words = new Set(normName(text).split(' '));
  const out = [];
  for (const raw of modelItems || []) {
    const name = asText(raw?.name);
    const price = asPrice(raw?.price);
    if (!name || price === null) continue;
    const tokens = normName(name).split(' ').filter(Boolean);
    const seen = tokens.filter((t) => words.has(t)).length;
    if (tokens.length && seen === 0) continue; // nothing of this name on the page: made up
    const priceOnPage = cents.has(Math.round(price * 100));
    const item = { name, price, kcal: asKcal(raw?.kcal), confidence: priceOnPage ? (seen === tokens.length ? 0.9 : 0.75) : 0.35, sourceText: '' };
    const size = asText(raw?.size, 30);
    if (size) item.size = size;
    if (!priceOnPage) item.note = 'price not found in the page text';
    out.push(item);
  }
  return dedupe(out);
}

function cleanFees(f) {
  if (!f || typeof f !== 'object') return null;
  const out = {};
  for (const k of ['delivery', 'service', 'smallOrder']) {
    const v = num(typeof f[k] === 'string' ? toNumber(f[k].replace(/[^\d.,]/g, '')) : f[k]);
    if (v !== null && v >= 0 && v < 100) out[k] = round2(v);
  }
  for (const k of ['servicePct', 'taxPct']) {
    const v = num(f[k]);
    if (v !== null && v >= 0 && v <= 50) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

// Restaurant name from the page heading or title: "Sunny Side Grill Delivery Menu | 12 Main St - DoorDash" -> "Sunny Side Grill".
export function restaurantFrom({ heading, title, host } = {}) {
  const strip = (s) =>
    String(s || '')
      .split(/\s[|–—·-]\s|\s\|\s?/)[0]
      .replace(/\b(delivery|menu|order online|online ordering|order|takeout|take-out|pickup|pick-up|near me|prices|restaurant menu)\b/gi, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
      .trim();
  const h = strip(heading);
  if (h && h.length <= 60) return h;
  const t = strip(title);
  if (t && t.length <= 60) return t;
  return String(host || '').replace(/^www\./, '');
}

// One page read -> a Capture. page = { url, title, heading, text } (text already redacted);
// model = { name, reply, usedImage } or null when no model ran / it failed.
export function buildCapture(page, model = null, now = new Date()) {
  let host = '';
  let path = '';
  try {
    const u = new URL(page.url);
    host = u.hostname.replace(/^www\./, '');
    path = u.pathname.slice(0, 80); // no query or hash: they can hold ids and tokens
  } catch {}
  const site = siteOf(host);
  const rules = parseMenuText(page.text);
  const reply = model ? parseModelReply(model.reply) : null;
  let items = rules.items;
  let method = 'text';
  const notes = [];
  if (reply) {
    const fromModel = verifyAgainstText(reply.items, page.text);
    // Rules items the model missed (their prices are certainly on the page), marked to check.
    const extra = rules.items
      .filter((r) => !fromModel.some((m) => m.price === r.price && nameSimilarity(m.name, r.name) >= 0.5) && !fromModel.some((m) => itemKey(m) === itemKey(r)))
      .map((r) => ({ ...r, confidence: Math.min(r.confidence, 0.5), note: r.note || 'found by the text rules only' }));
    items = fromModel.length ? [...fromModel, ...extra] : rules.items;
    method = fromModel.length ? (model.usedImage ? 'hybrid' : 'text+model') : 'text';
    if (!fromModel.length) notes.push('the model found no items; used the text rules');
  } else if (model) {
    notes.push(model.error ? `model failed: ${model.error}` : 'model reply was not JSON; used the text rules');
  }
  const fees = (reply && cleanFees(reply.fees)) || rules.fees;
  return {
    id: `c${now.getTime().toString(36)}`,
    capturedAt: now.toISOString(),
    source: { site, host, path, restaurant: asText(reply?.restaurant, 60) || restaurantFrom({ heading: page.heading, title: page.title, host }) },
    priceContext: priceContextOf(site),
    items: items.map((it) => ({ ...it, check: (it.confidence ?? 0) < 0.6 })),
    fees,
    method,
    model: reply ? model.name : null,
    notes,
  };
}

// Reading the same page again (after scrolling) adds what is new; an item read twice keeps the
// newer price. Items the user deleted stay deleted (pass their keys in `removed`).
export function mergeCaptures(prev, next, removed = []) {
  if (!prev) return next;
  const gone = new Set(removed);
  const byKey = new Map(prev.items.map((it) => [itemKey(it), it]));
  for (const it of next.items) {
    const k = itemKey(it);
    if (gone.has(k)) continue;
    const old = byKey.get(k);
    byKey.set(k, old && old.edited ? old : it);
  }
  return {
    ...next,
    id: prev.id,
    source: { ...next.source, restaurant: prev.source.restaurant || next.source.restaurant },
    priceContext: prev.priceContext,
    items: [...byKey.values()],
    fees: next.fees || prev.fees,
    notes: [...new Set([...(prev.notes || []), ...(next.notes || [])])].slice(-5),
  };
}

export { itemKey };

// ---------- to GoldenMunch ----------

// A Capture as a GoldenMunch menu: { name, items[], capture, fees }. Items keep GoldenMunch's
// item shape (nutrition the page does not show stays empty), plus check: true for "check me".
export function captureToMenu(capture) {
  const items = capture.items.map((it) => {
    const out = {
      name: it.size ? `${it.name} (${it.size})` : it.name,
      price: asPrice(it.price),
      kcal: asKcal(it.kcal ?? it.kcalShown),
      protein: null,
      fibre: null,
      sugar: null,
      addedSugar: null,
      fat: null,
    };
    if (it.check) out.check = true;
    return out;
  });
  return {
    name: capture.source.restaurant || capture.source.host || 'Captured menu',
    items,
    capture: {
      site: capture.source.site,
      host: capture.source.host,
      restaurant: capture.source.restaurant,
      capturedAt: capture.capturedAt,
      priceContext: capture.priceContext,
      method: capture.method,
      model: capture.model,
    },
    fees: capture.fees || null,
  };
}

// UTF-8 JSON as base64url (no + / =), for the URL hash.
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function encodeHandoff(menu) {
  return toBase64Url(JSON.stringify({ format: HANDOFF_FORMAT, version: HANDOFF_VERSION, menu }));
}

// Hash links over this length go as a downloaded file instead (some browsers cut long URLs).
export const MAX_HASH_URL = 60000;

export function handoffUrl(appUrl, menu) {
  const base = String(appUrl || '').split('#')[0];
  const url = `${base}#import=${encodeHandoff(menu)}`;
  return url.length <= MAX_HASH_URL ? url : null;
}
