// The GoldenMunch Reader extension's capture -> menu mapping, against a fixture page
// (test/fixtures/sample-menu.html) and canned Ollama replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseMenuText,
  buildCapture,
  captureToMenu,
  mergeCaptures,
  verifyAgainstText,
  parseModelReply,
  looksLikeMenu,
  isDeniedUrl,
  redact,
  siteOf,
  priceContextOf,
  restaurantFrom,
  handoffUrl,
  encodeHandoff,
  itemKey,
} from '../extension/lib/capture.js';
import { pickModels, extractWithFallback, isLocalUrl, listModels, extract } from '../extension/lib/ollama.js';
import { rankMenu } from '../src/rank.js';
import { readLink } from '../src/menu-io.js';

// Roughly what the browser's innerText gives for the fixture: one line per block, hidden
// elements left out.
function pageText(html) {
  return html
    .replace(/<head>[\s\S]*?<\/head>/i, '')
    .replace(/<div class="item hidden">[\s\S]*?<\/section>/g, '</section>')
    .replace(/<\/(div|p|h[1-6]|li|header|footer|section|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const html = readFileSync(new URL('./fixtures/sample-menu.html', import.meta.url), 'utf8');
const raw = pageText(html);
const text = redact(raw);
const page = { url: 'https://sunnysidegrill.example/menu?session=abc123#top', title: 'Sunny Side Grill Menu | Order Online - Pickup or Delivery', heading: 'Sunny Side Grill', text };
const find = (items, name, size) => items.find((it) => it.name === name && (size === undefined || it.size === size));

test('the fixture reads like a page (hidden item left out)', () => {
  assert.match(raw, /Classic Smash Burger/);
  assert.doesNotMatch(raw, /Secret Menu Item/);
});

test('redact removes the address line, phone and e-mail before anything else sees the text', () => {
  assert.doesNotMatch(text, /Maple/);
  assert.doesNotMatch(text, /555/);
  assert.doesNotMatch(text, /hello@/);
  assert.match(text, /\[phone\]/);
  assert.equal(redact('Pick up at 1600 Pennsylvania Ave today'), 'Pick up at [address] today');
  assert.equal(redact('card 4111 1111 1111 1111'), 'card [number]');
  assert.match(redact('Classic Burger $9.49'), /Classic Burger \$9\.49/); // menu text untouched
});

test('rules parser reads every layout in the fixture', () => {
  const { items, fees } = parseMenuText(text);
  const names = items.map((it) => `${it.name}${it.size ? ` (${it.size})` : ''} ${it.price}`);
  assert.deepEqual(names, [
    'Classic Smash Burger 9.49',
    'Crispy Chicken Sandwich 8.99',
    'Veggie Burger 8.49',
    'Grilled Chicken Bowl 11.25',
    'Steak Bowl 12.75',
    'Fries (Small) 2.99',
    'Fries (Large) 4.49',
    'Side Salad 3.49',
    'Fountain Drink 1.99',
    'Chocolate Shake 4.99',
  ]);
  assert.equal(find(items, 'Classic Smash Burger').kcal, 780); // kcal on the line below the price
  assert.equal(find(items, 'Crispy Chicken Sandwich').kcal, 650);
  assert.equal(find(items, 'Veggie Burger').kcal, 540); // kcal on the same line
  assert.equal(find(items, 'Steak Bowl').kcal, 810);
  assert.equal(find(items, 'Fries', 'Small').kcal, null); // a range: left empty
  assert.equal(find(items, 'Fountain Drink').kcal, null); // never borrows the next item's kcal
  assert.ok(find(items, 'Fountain Drink').confidence < 0.6, '"From $1.99" is flagged');
  assert.ok(find(items, 'Chocolate Shake').confidence < 0.6, 'was/now prices are flagged');
  assert.ok(find(items, 'Classic Smash Burger').confidence >= 0.6);
  assert.deepEqual(fees, { delivery: 2.99, servicePct: 15, taxPct: 8.25 });
});

test('fees, promos and the header never become items', () => {
  const { items } = parseMenuText(text);
  for (const it of items) assert.doesNotMatch(it.name, /fee|tax|spend|save|sunny side grill|deliver/i);
});

test('rules capture (no model) maps to a GoldenMunch menu that ranks', () => {
  const cap = buildCapture(page, null, new Date('2026-12-23T12:00:00Z'));
  assert.equal(cap.method, 'text');
  assert.equal(cap.model, null);
  assert.deepEqual(cap.source, { site: 'direct', host: 'sunnysidegrill.example', path: '/menu', restaurant: 'Sunny Side Grill' });
  assert.equal(cap.priceContext, 'direct-site');
  const menu = captureToMenu(cap);
  assert.equal(menu.name, 'Sunny Side Grill');
  assert.equal(menu.items.length, 10);
  assert.deepEqual(menu.items[0], { name: 'Classic Smash Burger', price: 9.49, kcal: 780, protein: null, fibre: null, sugar: null, addedSugar: null, fat: null });
  assert.equal(menu.items[5].name, 'Fries (Small)');
  assert.equal(menu.items[8].check, true);
  assert.deepEqual(menu.capture, { site: 'direct', host: 'sunnysidegrill.example', restaurant: 'Sunny Side Grill', capturedAt: '2026-12-23T12:00:00.000Z', priceContext: 'direct-site', method: 'text', model: null });
  assert.deepEqual(menu.fees, { delivery: 2.99, servicePct: 15, taxPct: 8.25 });
  // The menu plugs straight into the ranking: priced items with kcal rank, the rest wait for kcal.
  const { ranked, unpriced } = rankMenu(menu.items, { blend: 0.5 });
  assert.equal(ranked.length, 6);
  assert.equal(unpriced.length, 4); // fries x2, drink, shake: no single kcal on the page
  assert.equal(ranked[0].item.name, 'Classic Smash Burger'); // 780 kcal for $9.49 is the most kcal per $
});

const MODEL_REPLY = JSON.stringify({
  restaurant: 'Sunny Side Grill',
  items: [
    { name: 'Classic Smash Burger', price: 9.49, kcal: 780 },
    { name: 'Crispy Chicken Sandwich', price: 8.99, kcal: 650 },
    { name: 'Veggie Burger', price: 8.49, kcal: 540 },
    { name: 'Grilled Chicken Bowl', price: 11.25, kcal: 720 },
    { name: 'Steak Bowl', price: 12.15, kcal: 810 }, // misread digit: not in the page text
    { name: 'Fries', size: 'Small', price: 2.99 },
    { name: 'Fries', size: 'Large', price: 4.49 },
    { name: 'Lobster Roll', price: 19.99 }, // made up: nothing like it on the page
    { name: 'Fountain Drink', price: 1.99 },
    { name: 'Chocolate Shake', price: '$4.99' },
  ],
  fees: { delivery: 2.99, servicePct: 15, taxPct: 8.25 },
});

test('hybrid capture: model items are checked against the page text', () => {
  const cap = buildCapture(page, { name: 'qwen2.5vl:7b', reply: MODEL_REPLY, usedImage: true });
  assert.equal(cap.method, 'hybrid');
  assert.equal(cap.model, 'qwen2.5vl:7b');
  assert.ok(!find(cap.items, 'Lobster Roll'), 'made-up item dropped');
  const steak = find(cap.items, 'Steak Bowl');
  assert.equal(steak.price, 12.15);
  assert.equal(steak.check, true, 'a price not on the page is flagged');
  assert.equal(find(cap.items, 'Classic Smash Burger').check, false);
  assert.equal(find(cap.items, 'Chocolate Shake').price, 4.99, '"$4.99" string read as a number');
  // Side Salad: the model missed it, the text rules found it; kept and flagged.
  const salad = find(cap.items, 'Side Salad');
  assert.ok(salad);
  assert.equal(salad.check, true);
  // No duplicates of items both found.
  assert.equal(cap.items.filter((it) => it.name === 'Classic Smash Burger').length, 1);
  assert.equal(cap.items.filter((it) => it.name === 'Fries').length, 2);
  assert.deepEqual(cap.fees, { delivery: 2.99, servicePct: 15, taxPct: 8.25 });
});

test('a bad or failed model reply falls back to the text rules', () => {
  const junk = buildCapture(page, { name: 'llava', reply: 'Sorry, I cannot read that.', usedImage: true });
  assert.equal(junk.method, 'text');
  assert.equal(junk.items.length, 10);
  assert.match(junk.notes[0], /not JSON/);
  const failed = buildCapture(page, { error: 'Ollama is not running' });
  assert.equal(failed.method, 'text');
  assert.match(failed.notes[0], /not running/);
});

test('parseModelReply reads fenced, wrapped and bare-array JSON', () => {
  assert.equal(parseModelReply('```json\n{"items":[{"name":"A","price":1}]}\n```').items.length, 1);
  assert.equal(parseModelReply('Here you go: {"items":[]} hope it helps').items.length, 0);
  assert.equal(parseModelReply('[{"name":"A","price":1}]').items.length, 1);
  assert.equal(parseModelReply('{"restaurant":"x"}'), null);
  assert.equal(parseModelReply(''), null);
});

test('verifyAgainstText drops items with no name or price and keeps sizes', () => {
  const out = verifyAgainstText([{ name: '', price: 3 }, { name: 'Fries', price: 0 }, { name: 'Fries', size: 'Large', price: 4.49 }], 'Fries\nLarge $4.49');
  assert.deepEqual(out, [{ name: 'Fries', price: 4.49, kcal: null, confidence: 0.9, sourceText: '', size: 'Large' }]);
});

test('reading the page again merges: new items added, edits and deletions kept', () => {
  const first = buildCapture(page);
  first.items[0] = { ...first.items[0], price: 9.99, edited: true }; // the user fixed a price
  const removed = [itemKey(first.items[1])];
  first.items.splice(1, 1); // and deleted a row
  const more = buildCapture({ ...page, text: `${text}\nKids Meal\n$5.49\n410 Cal` });
  const merged = mergeCaptures(first, more, removed);
  assert.equal(find(merged.items, 'Classic Smash Burger').price, 9.99);
  assert.ok(!find(merged.items, 'Crispy Chicken Sandwich'));
  assert.equal(find(merged.items, 'Kids Meal').kcal, 410);
  assert.equal(merged.id, first.id);
});

test('looksLikeMenu: menus yes, checkout and article pages no', () => {
  assert.equal(looksLikeMenu(text).ok, true);
  assert.equal(looksLikeMenu('Checkout\nOrder summary\nBurger $9.49\nTotal $12.30\nPlace order').ok, false);
  assert.equal(looksLikeMenu('A blog post about burgers. They cost about $9 now.').ok, false);
});

test('deny-list: never reads checkout, cart, account, order, sign-in or browser pages', () => {
  for (const url of [
    'https://www.doordash.com/checkout/',
    'https://www.doordash.com/cart',
    'https://www.ubereats.com/orders/123',
    'https://www.grubhub.com/account/addresses',
    'https://example.com/login?next=/menu',
    'https://accounts.google.com/',
    'chrome://extensions',
    'file:///C:/menu.html',
    'not a url',
  ])
    assert.equal(isDeniedUrl(url), true, url);
  for (const url of [
    'https://www.doordash.com/store/sunny-side-grill-123/',
    'https://order.toasttab.com/online/sunny-side-grill',
    'https://www.ubereats.com/store/sunny-side-grill/abc',
    'https://sunnysidegrill.example/order-online',
    'http://localhost:5186/test/fixtures/sample-menu.html',
  ])
    assert.equal(isDeniedUrl(url), false, url);
});

test('sites and price contexts', () => {
  assert.equal(siteOf('www.doordash.com'), 'doordash');
  assert.equal(siteOf('order.toasttab.com'), 'toast');
  assert.equal(siteOf('www.seamless.com'), 'grubhub');
  assert.equal(siteOf('sunnysidegrill.example'), 'direct');
  assert.equal(priceContextOf('ubereats'), 'delivery-app');
  assert.equal(priceContextOf('toast'), 'direct-site');
  assert.equal(restaurantFrom({ heading: '', title: 'Sunny Side Grill Delivery Menu | 42 Maple St - DoorDash' }), 'Sunny Side Grill');
  assert.equal(restaurantFrom({ heading: '', title: '', host: 'www.sunny.example' }), 'sunny.example');
});

test('hand-off: the extension link opens in GoldenMunch as the same menu', () => {
  const menu = captureToMenu(buildCapture({ ...page, text: `${text}\nCrème Brûlée\n$6.50` }));
  const url = handoffUrl('https://rdonegan5.github.io/GoldenMunch/#old', menu);
  assert.match(url, /^https:\/\/rdonegan5\.github\.io\/GoldenMunch\/#import=[A-Za-z0-9_-]+$/);
  const back = readLink(url.slice(url.indexOf('#')));
  assert.ok(back.menu, back.error);
  assert.equal(back.menu.name, 'Sunny Side Grill');
  assert.deepEqual(back.menu.items, menu.items);
  assert.ok(back.menu.items.some((it) => it.name === 'Crème Brûlée'));
  assert.deepEqual(back.menu.capture, menu.capture);
  assert.deepEqual(back.menu.fees, menu.fees);
  // Too big for a link: the popup saves a file instead.
  const huge = { ...menu, items: Array.from({ length: 2000 }, (_, i) => ({ name: `Item number ${i} with a long name`, price: 1 + i / 100 })) };
  assert.equal(handoffUrl('https://x.example/', huge), null);
  assert.ok(encodeHandoff(huge).length > 60000);
});

// ---------- Ollama (fake fetch: no model needed) ----------

const INSTALLED = [
  { name: 'nomic-embed-text:latest', details: { families: ['nomic-bert'] } },
  { name: 'llava:7b', details: { families: ['llama', 'clip'] } },
  { name: 'qwen2.5vl:7b', details: { families: ['qwen25vl'] } },
  { name: 'llama3.2:3b', details: { families: ['llama'] } },
];

test('pickModels: best vision model first, a text model as fallback, embeddings never', () => {
  assert.deepEqual(pickModels(INSTALLED), { vision: 'qwen2.5vl:7b', text: 'llama3.2:3b' });
  assert.deepEqual(pickModels(INSTALLED, 'llava:7b'), { vision: 'llava:7b', text: 'llama3.2:3b' });
  assert.deepEqual(pickModels(INSTALLED, 'llama3.2:3b'), { vision: null, text: 'llama3.2:3b' });
  assert.deepEqual(pickModels([{ name: 'nomic-embed-text' }]), { vision: null, text: null });
  assert.deepEqual(pickModels([]), { vision: null, text: null });
});

test('only a local Ollama address is ever called', async () => {
  assert.equal(isLocalUrl('http://localhost:11434'), true);
  assert.equal(isLocalUrl('http://127.0.0.1:11434'), true);
  assert.equal(isLocalUrl('https://ollama.example.com'), false);
  assert.equal(isLocalUrl('http://localhost.evil.com'), false);
  let called = false;
  const spy = async () => ((called = true), { ok: true, json: async () => ({}) });
  await assert.rejects(listModels('https://ollama.example.com', spy), /local/);
  await assert.rejects(extract({ base: 'http://192.168.1.5:11434', model: 'x', text: 't' }, spy), /local/);
  assert.equal(called, false);
});

function fakeOllama({ failVision = false, down = false } = {}) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
    if (down) throw new TypeError('fetch failed');
    if (url.endsWith('/api/tags')) return { ok: true, status: 200, json: async () => ({ models: INSTALLED }) };
    const body = JSON.parse(init.body);
    if (failVision && body.model === 'qwen2.5vl:7b') return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ message: { content: MODEL_REPLY } }) };
  };
  return { fetchFn, calls };
}

test('extractWithFallback: sends text + screenshot to the vision model with a JSON schema', async () => {
  const { fetchFn, calls } = fakeOllama();
  const out = await extractWithFallback({ base: 'http://localhost:11434', text, image: 'BASE64' }, fetchFn);
  assert.deepEqual({ name: out.name, usedImage: out.usedImage }, { name: 'qwen2.5vl:7b', usedImage: true });
  const chat = calls[1];
  assert.equal(chat.url, 'http://localhost:11434/api/chat');
  assert.equal(chat.body.model, 'qwen2.5vl:7b');
  assert.deepEqual(chat.body.messages[0].images, ['BASE64']);
  assert.match(chat.body.messages[0].content, /Classic Smash Burger/);
  assert.doesNotMatch(chat.body.messages[0].content, /Maple|555/); // redacted text only
  assert.equal(chat.body.stream, false);
  assert.equal(chat.body.format.type, 'object');
});

test('extractWithFallback: vision model fails -> text model; Ollama down -> error for the rules', async () => {
  const a = fakeOllama({ failVision: true });
  const out = await extractWithFallback({ base: 'http://localhost:11434', text, image: 'BASE64' }, a.fetchFn);
  assert.equal(out.name, 'llama3.2:3b');
  assert.equal(out.usedImage, false);
  assert.equal(a.calls[2].body.messages[0].images, undefined);
  const b = fakeOllama({ down: true });
  const down = await extractWithFallback({ base: 'http://localhost:11434', text, image: null }, b.fetchFn);
  assert.match(down.error, /not running/);
  // ...and the capture still works from the page text.
  assert.equal(buildCapture(page, down).items.length, 10);
});
