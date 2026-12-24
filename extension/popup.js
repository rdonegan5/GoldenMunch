// GoldenMunch Reader popup: switches, the read result as an editable table, and the hand-off.
import { captureToMenu, handoffUrl, isDeniedUrl, siteOf, termsWarning, SITE_NAMES, itemKey, HANDOFF_FORMAT, HANDOFF_VERSION } from './lib/capture.js';
import { listModels, pickModels, isLocalUrl, DEFAULT_OLLAMA } from './lib/ollama.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const DEFAULTS = { autoRead: false, keepAutoOn: false, disabledHosts: [], ollamaUrl: DEFAULT_OLLAMA, model: '', useScreenshot: true, appUrl: 'https://rdonegan5.github.io/GoldenMunch/' };
let s = { ...DEFAULTS };
let tab = null;
let host = '';
let state = null;
const key = () => `tab:${tab.id}`;

async function loadSettings() {
  s = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
}
const saveSettings = (patch) => {
  s = { ...s, ...patch };
  return chrome.storage.local.set(patch);
};
const saveState = () => chrome.storage.session.set({ [key()]: state });

// ---------- switches ----------

function renderSwitches() {
  const readable = tab?.url && !isDeniedUrl(tab.url);
  $('auto').checked = s.autoRead;
  $('site').checked = !s.disabledHosts.includes(host);
  $('site').disabled = !readable;
  $('site-label').textContent = host ? `Auto-read on ${host}` : 'Auto-read on this site';
  $('read').disabled = !readable;
  $('auto-note').textContent = s.autoRead
    ? 'ON: each menu page you open is read once, with a pill on the page while it reads. Never checkout, cart or account pages.'
    : 'Off. Click "Read this page now" to read a page once.';
  const site = siteOf(host);
  $('terms').hidden = !termsWarning(site);
  $('terms').textContent = `⚠️ ${SITE_NAMES[site]}'s terms ban robots and scraping. This reads only the page you opened, on your PC, for your own use, and shares nothing. Your call; not legal advice.`;
  $('useScreenshot').checked = s.useScreenshot;
  $('keepAutoOn').checked = s.keepAutoOn;
  $('ollamaUrl').value = s.ollamaUrl;
  $('model').value = s.model;
  $('appUrl').value = s.appUrl;
  $('off-sites').innerHTML = s.disabledHosts.length
    ? `<p class="hint">Auto-read is off on:</p>${s.disabledHosts.map((h) => `<span class="off-site">${esc(h)} <button type="button" class="ghost small" data-on="${esc(h)}">turn on</button></span>`).join('')}`
    : '';
}

// ---------- result ----------

function renderState() {
  if (!tab?.url || isDeniedUrl(tab.url)) {
    $('status').textContent = 'GoldenMunch never reads this kind of page (checkout, cart, account, orders, sign-in, or a browser page).';
    $('result').hidden = true;
    return;
  }
  $('status').textContent = state?.message || '';
  $('status').className = `status ${state?.status || ''}`;
  const c = state?.capture;
  $('result').hidden = !c;
  if (!c) return;
  $('restaurant').value = c.source.restaurant || '';
  $('context').value = c.priceContext;
  $('rows').innerHTML = c.items
    .map(
      (it, i) => `<tr class="${it.check ? 'chk' : ''}" data-i="${i}" title="${esc(it.note || it.sourceText || '')}">
        <td><input data-k="name" value="${esc(it.name)}" /></td>
        <td><input data-k="size" value="${esc(it.size || '')}" class="size" /></td>
        <td><input data-k="price" type="number" step="0.01" min="0" value="${esc(it.price ?? '')}" class="num" /></td>
        <td><input data-k="kcal" type="number" step="1" min="0" value="${esc(it.kcal ?? '')}" class="num" /></td>
        <td><button type="button" class="ghost small" data-del="${i}" aria-label="Delete row">✕</button></td>
      </tr>`,
    )
    .join('');
  const f = c.fees;
  $('fees').textContent = f
    ? `Fees seen: ${[
        f.delivery != null && `delivery $${f.delivery.toFixed(2)}`,
        f.servicePct != null && `service ${f.servicePct}%`,
        f.service != null && `service $${f.service.toFixed(2)}`,
        f.smallOrder != null && `small order $${f.smallOrder.toFixed(2)}`,
        f.taxPct != null && `tax ${f.taxPct}%`,
      ]
        .filter(Boolean)
        .join(', ')}`
    : '';
  const how = { hybrid: 'page text + screenshot', 'text+model': 'page text + model', text: 'page text rules (no model)' }[c.method] || c.method;
  $('method').textContent = `Read with ${how}${c.model ? ` · ${c.model} on this PC` : ''}${state.modelError ? ` · model: ${state.modelError}` : ''}${c.notes?.length ? ` · ${c.notes.join('; ')}` : ''}`;
}

$('rows').addEventListener('input', (e) => {
  const tr = e.target.closest('tr');
  const k = e.target.dataset.k;
  if (!tr || !k || !state?.capture) return;
  const it = state.capture.items[Number(tr.dataset.i)];
  if (k === 'price' || k === 'kcal') it[k] = e.target.value === '' ? null : Number(e.target.value);
  else it[k] = e.target.value;
  it.edited = true;
  it.check = false;
  tr.classList.remove('chk');
  saveState();
});

$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]');
  if (!b || !state?.capture) return;
  const [gone] = state.capture.items.splice(Number(b.dataset.del), 1);
  state.removed = [...(state.removed || []), itemKey(gone)];
  saveState().then(renderState);
});

$('restaurant').addEventListener('input', (e) => {
  if (!state?.capture) return;
  state.capture.source.restaurant = e.target.value;
  saveState();
});
$('context').addEventListener('change', (e) => {
  if (!state?.capture) return;
  state.capture.priceContext = e.target.value;
  saveState();
});

const menuOut = () => captureToMenu({ ...state.capture, items: state.capture.items.filter((it) => it.name && it.price > 0) });

function download() {
  const menu = menuOut();
  const blob = new Blob([JSON.stringify({ format: HANDOFF_FORMAT, version: HANDOFF_VERSION, menu }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `goldenmunch-${(menu.name || 'menu').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

$('send').addEventListener('click', () => {
  if (!state?.capture) return;
  const url = handoffUrl(s.appUrl || DEFAULTS.appUrl, menuOut());
  if (url) chrome.tabs.create({ url });
  else {
    download();
    $('status').textContent = 'This menu is too big for a link, so it was saved as a file: in GoldenMunch, use "Import file".';
  }
});
$('download').addEventListener('click', () => state?.capture && download());
$('clear').addEventListener('click', async () => {
  await chrome.storage.session.remove(key());
  state = null;
  renderState();
});

$('read').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'read', tabId: tab.id });
  $('status').textContent = 'Reading this page…';
});

// ---------- switches and settings ----------

$('auto').addEventListener('change', async (e) => {
  await saveSettings({ autoRead: e.target.checked });
  renderSwitches();
});
$('site').addEventListener('change', async (e) => {
  const hosts = new Set(s.disabledHosts);
  if (e.target.checked) hosts.delete(host);
  else hosts.add(host);
  await saveSettings({ disabledHosts: [...hosts] });
  renderSwitches();
});
$('off-sites').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-on]');
  if (!b) return;
  await saveSettings({ disabledHosts: s.disabledHosts.filter((h) => h !== b.dataset.on) });
  renderSwitches();
});
$('useScreenshot').addEventListener('change', (e) => saveSettings({ useScreenshot: e.target.checked }));
$('keepAutoOn').addEventListener('change', (e) => saveSettings({ keepAutoOn: e.target.checked }));
$('model').addEventListener('change', (e) => saveSettings({ model: e.target.value.trim() }));
$('appUrl').addEventListener('change', (e) => {
  const v = e.target.value.trim();
  if (/^https?:\/\//.test(v)) saveSettings({ appUrl: v });
  else e.target.value = s.appUrl;
});
$('ollamaUrl').addEventListener('change', (e) => {
  const v = e.target.value.trim().replace(/\/+$/, '') || DEFAULT_OLLAMA;
  if (isLocalUrl(v)) {
    saveSettings({ ollamaUrl: v });
    $('test-msg').textContent = '';
  } else {
    e.target.value = s.ollamaUrl;
    $('test-msg').textContent = 'Only an address on this PC (localhost, 127.0.0.1) is allowed: menus never leave the PC.';
  }
});
$('test').addEventListener('click', async () => {
  $('test-msg').textContent = 'Asking Ollama…';
  try {
    const models = await listModels(s.ollamaUrl);
    const pick = pickModels(models, s.model);
    $('models').innerHTML = models.map((m) => `<option value="${esc(m.name)}"></option>`).join('');
    $('test-msg').textContent = models.length
      ? `Ollama is running. Will use: ${pick.vision ? `${pick.vision} (sees the screenshot)` : 'no vision model'}${pick.text ? `, text fallback ${pick.text}` : ''}.`
      : 'Ollama is running but has no models. Try: ollama pull qwen2.5vl:7b';
  } catch (e) {
    $('test-msg').textContent = `${e.message}. Without Ollama, the page text rules still work.`;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && tab && changes[key()]) {
    state = changes[key()].newValue || null;
    // Don't redraw the table under the user's cursor for their own edits.
    if (!document.activeElement?.closest('#rows, .meta')) renderState();
  }
  if (area === 'local') loadSettings().then(renderSwitches);
});

// ---------- start ----------

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    host = new URL(tab.url).hostname;
  } catch {
    host = '';
  }
  await loadSettings();
  state = (await chrome.storage.session.get(key()))[key()] || null;
  renderSwitches();
  renderState();
})();
