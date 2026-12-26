// GoldenMunch UI: pick or type a menu, tune the ranking, see the best picks. Everything stays in this browser.
import { rankMenu, parseMenu, menuFromChain } from './rank.js?v=202612260730';
import './feedback-init.js?v=202612260730';
import { load, save, putMenu, removeMenu } from './store.js?v=202612260730';
import { readLink, readMenu, findTarget, suggestMerge, applySuggestions, feeSuggestion, captureLabel, encodeMenu, encodeLink } from './menu-io.js?v=202612260730';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (x) => `$${x.toFixed(2)}`;
const fmt = (x, d = 0) => (x >= 100 || d === 0 ? Math.round(x).toString() : x.toFixed(d));

let data = load(localStorage);
let chains = [];
const SETTING_IDS = ['minProtein', 'maxKcal', 'fee', 'servicePct', 'taxPct'];

const current = () => data.menus.find((m) => m.id === data.current) || null;
const persist = () => save(localStorage, data);

function settings() {
  const s = data.settings || {};
  return {
    blend: (s.blend ?? 50) / 100,
    minProtein: s.minProtein ?? null,
    maxKcal: s.maxKcal ?? null,
    delivery: !!s.delivery,
    fee: s.fee ?? 0,
    servicePct: s.servicePct ?? 0,
    taxPct: s.taxPct ?? 0,
  };
}

// ---------- menus ----------

function openChain(id) {
  const saved = data.menus.find((m) => m.chain === id);
  if (saved) data.current = saved.id;
  else data = putMenu(data, menuFromChain(chains.find((c) => c.id === id))).data;
  persist();
  renderAll();
}

function newMenu(items = []) {
  data = putMenu(data, { name: 'My menu', items }).data;
  persist();
  renderAll();
}

function touch() {
  const m = current();
  if (!m) return;
  data = putMenu(data, m).data;
  persist();
}

// ---------- render ----------

function renderChips() {
  const cur = current();
  const custom = data.menus.filter((m) => !m.chain);
  const chainChips = chains.map((c) => {
    const on = cur && cur.chain === c.id;
    return `<button type="button" class="chip${on ? ' on' : ''}" data-chain="${esc(c.id)}"><span class="emoji">${c.emoji || '🍽️'}</span>${esc(c.name)}</button>`;
  });
  const mine = custom.map((m) => {
    const on = cur && cur.id === m.id;
    return `<button type="button" class="chip mine${on ? ' on' : ''}" data-menu="${esc(m.id)}"><span class="emoji">⭐</span>${esc(m.name || 'My menu')}</button>`;
  });
  $('chips').innerHTML = [...mine, ...chainChips, '<button type="button" class="chip add" data-new="1">+ My own</button>'].join('');
  const src = cur && cur.source;
  const cap = cur && cur.capture ? ` ${esc(captureLabel(cur.capture))}.` : '';
  $('source').innerHTML =
    (src
      ? `Nutrition: <a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.title)}</a>, checked ${esc(src.checked)}.${cap ? '' : ' Add your local prices.'}`
      : cur
        ? 'Your own menu. Saved on this device.'
        : 'Pick a chain or start your own.') + cap;
}

const FIELDS = [
  ['name', 'Item', 'text', ''],
  ['price', '$', 'decimal', '0.01'],
  ['kcal', 'kcal', 'numeric', '1'],
  ['protein', 'protein g', 'decimal', '0.5'],
];
const MORE = [
  ['fibre', 'fibre g'],
  ['sugar', 'sugar g'],
  ['fat', 'fat g'],
];

function renderEditor() {
  const m = current();
  $('menu-name').value = m ? m.name : '';
  $('menu-name').disabled = !m;
  $('delete-menu').hidden = !m;
  if (!m) {
    $('items').innerHTML = '';
    return;
  }
  $('items').innerHTML = m.items
    .map(
      (it, i) => `<div class="item${it.check ? ' check' : ''}" data-i="${i}"${it.check ? ' title="Read from a web page: check the name and price"' : ''}>
        ${FIELDS.map(([k, label, mode, step]) => {
          const v = it[k] ?? '';
          return k === 'name'
            ? `<input class="f-name" data-k="name" value="${esc(v)}" placeholder="${label}" aria-label="${label}" />`
            : `<label class="f-num"><input data-k="${k}" type="number" inputmode="${mode}" step="${step}" min="0" value="${esc(v)}" placeholder="–" /><span>${label}</span></label>`;
        }).join('')}
        <details class="more"><summary aria-label="More">⋯</summary>
          ${MORE.map(([k, label]) => `<label class="f-num"><input data-k="${k}" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(it[k] ?? '')}" placeholder="–" /><span>${label}</span></label>`).join('')}
          <button type="button" class="ghost small danger" data-del="${i}">Remove</button>
        </details>
      </div>`,
    )
    .join('');
}

function renderResults() {
  const m = current();
  const s = settings();
  const pct = Math.round(s.blend * 100);
  $('blend-label').textContent = pct === 50 ? 'Even mix' : pct < 50 ? `${100 - pct}% calories` : `${pct}% protein`;
  $('delivery-fields').hidden = !s.delivery;
  if (!m || !m.items.length) {
    $('ranked').innerHTML = '<li class="empty">Pick a menu or add items to see picks.</li>';
    $('unpriced').innerHTML = '';
    $('filtered').innerHTML = '';
    $('count').textContent = '';
    return;
  }
  const { ranked, filtered, unpriced } = rankMenu(m.items, s);
  $('count').textContent = ranked.length ? `${ranked.length} ranked` : '';
  $('ranked').innerHTML = ranked.length
    ? ranked.map((r, i) => card(r, i, s)).join('')
    : `<li class="empty">${unpriced.length ? 'Add prices below to rank this menu.' : 'Nothing fits your limits.'}</li>`;
  $('unpriced').innerHTML = unpriced.length
    ? `<div class="card unpriced"><h3>Add prices <span class="count">${unpriced.length}</span></h3>
        <p class="hint">Copy them from your app or the counter.</p>
        ${unpriced
          .map(
            ({ item, index }) => `<label class="quick"><span>${esc(item.name)}</span>
              <span class="quick-in"><em>${item.price == null ? '$' : 'kcal'}</em><input type="number" inputmode="decimal" step="0.01" min="0" data-quick="${index}" data-k="${item.price == null ? 'price' : 'kcal'}" placeholder="${item.price == null ? 'price' : 'kcal'}" /></span></label>`,
          )
          .join('')}</div>`
    : '';
  $('filtered').innerHTML = filtered.length
    ? `<details class="filtered"><summary>${filtered.length} hidden by your limits</summary><ul>${filtered
        .map((f) => `<li><b>${esc(f.item.name)}</b> <span>${esc(f.why)}</span></li>`)
        .join('')}</ul></details>`
    : '';
}

function card(r, i, s) {
  const it = r.item;
  const f = r.filling.score;
  const fill = f == null ? '' : `<span class="stat fill" title="A rough guess, not science">😋 Filling ${f}${r.filling.partial ? '*' : ''}</span>`;
  const delivered = s.delivery ? `<span class="sub">${money(it.price)} + fees</span>` : '';
  return `<li class="pick${i === 0 ? ' best' : ''}">
    <div class="rank">${i + 1}</div>
    <div class="pick-main">
      <div class="pick-top"><b class="pick-name">${esc(it.name)}</b><span class="price">${money(r.total)}${delivered}</span></div>
      <div class="pick-sub">${fmt(it.kcal)} kcal · ${fmt(it.protein ?? 0)} g protein</div>
      <div class="stats">
        <span class="stat kcal">🔥 ${fmt(r.kcalPerDollar)} kcal/$</span>
        <span class="stat prot">💪 ${fmt(r.proteinPerDollar, 1)} g/$</span>
        ${fill}
      </div>
      <div class="bar" aria-label="Score ${r.score} of 100"><i style="width:${Math.max(4, r.score)}%"></i></div>
    </div>
  </li>`;
}

function renderSettings() {
  const s = data.settings || {};
  $('blend').value = s.blend ?? 50;
  $('delivery').checked = !!s.delivery;
  for (const id of SETTING_IDS) $(id).value = s[id] ?? '';
}

function renderAll() {
  renderChips();
  renderSettings();
  renderEditor();
  renderResults();
}

// ---------- events ----------

$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.chain) openChain(b.dataset.chain);
  else if (b.dataset.menu) {
    data.current = b.dataset.menu;
    persist();
    renderAll();
  } else if (b.dataset.new) newMenu([{ name: '', price: null, kcal: null, protein: null }]);
});

$('blend').addEventListener('input', (e) => {
  data.settings = { ...data.settings, blend: Number(e.target.value) };
  persist();
  renderResults();
});
$('delivery').addEventListener('change', (e) => {
  data.settings = { ...data.settings, delivery: e.target.checked };
  persist();
  renderResults();
});
for (const id of SETTING_IDS) {
  $(id).addEventListener('input', (e) => {
    const v = e.target.value === '' ? null : Number(e.target.value);
    data.settings = { ...data.settings, [id]: Number.isFinite(v) ? v : null };
    persist();
    renderResults();
  });
}

$('menu-name').addEventListener('input', (e) => {
  const m = current();
  if (!m) return;
  m.name = e.target.value;
  touch();
  renderChips();
});

$('delete-menu').addEventListener('click', () => {
  const m = current();
  if (!m) return;
  const what = m.chain ? `your prices for ${m.name}` : `"${m.name}"`;
  if (!confirm(`Delete ${what}?`)) return;
  data = removeMenu(data, m.id);
  persist();
  renderAll();
});

$('items').addEventListener('input', (e) => {
  const row = e.target.closest('.item');
  const k = e.target.dataset.k;
  const m = current();
  if (!row || !k || !m) return;
  const it = m.items[Number(row.dataset.i)];
  it[k] = k === 'name' ? e.target.value : e.target.value === '' ? null : Number(e.target.value);
  if (it.check) {
    delete it.check; // the user has looked at it
    row.classList.remove('check');
    row.removeAttribute('title');
  }
  touch();
  renderResults();
});

$('items').addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]');
  const m = current();
  if (!b || !m) return;
  m.items.splice(Number(b.dataset.del), 1);
  touch();
  renderEditor();
  renderResults();
});

// Quick price fields under the results: commit on change (blur / Enter) so typing isn't interrupted.
$('unpriced').addEventListener('change', (e) => {
  const input = e.target.closest('[data-quick]');
  const m = current();
  if (!input || !m || input.value === '') return;
  m.items[Number(input.dataset.quick)][input.dataset.k] = Number(input.value);
  touch();
  renderEditor();
  renderResults();
});

$('add-item').addEventListener('click', () => {
  if (!current()) return newMenu([{ name: '', price: null, kcal: null, protein: null }]);
  current().items.push({ name: '', price: null, kcal: null, protein: null });
  touch();
  renderEditor();
  renderResults();
  $('items').lastElementChild?.querySelector('input')?.focus();
});

$('show-paste').addEventListener('click', () => {
  $('paste').hidden = !$('paste').hidden;
  if (!$('paste').hidden) $('paste-text').focus();
});

$('paste-add').addEventListener('click', () => {
  const { items, skipped } = parseMenu($('paste-text').value);
  if (!items.length) {
    $('paste-msg').textContent = 'No items found. Try: Burger, 5.99, 500, 25';
    return;
  }
  if (!current()) newMenu(items);
  else {
    current().items.push(...items);
    touch();
  }
  $('paste-text').value = '';
  $('paste-msg').textContent = `Added ${items.length}${skipped ? `, skipped ${skipped}` : ''}.`;
  renderAll();
});

// ---------- import / export ----------
// An import (a #import= link from the GoldenMunch Reader extension, or a JSON file) is shown as
// suggestions first. It never changes a price or kcal the user typed unless they tick it.

let pending = null; // { menu, target: 'new' | <menu id> | 'chain:<id>', suggestions, ticked: Set, fees, feeOn } | { error }

function startImport(result) {
  if (!result) return;
  if (result.error) pending = { error: result.error };
  else {
    const t = findTarget(result.menu, data.menus, chains);
    pending = { menu: result.menu, target: t ? (t.kind === 'menu' ? t.id : `chain:${t.id}`) : 'new' };
    const fees = feeSuggestion(result.menu.fees, data.settings || {});
    pending.fees = fees;
    pending.feeOn = !!fees?.on;
    prepareTarget();
  }
  renderImporter();
  $('importer').scrollIntoView({ block: 'nearest' });
}

function targetMenu(target) {
  if (target === 'new') return null;
  if (target.startsWith('chain:')) {
    const c = chains.find((x) => `chain:${x.id}` === target);
    return c ? menuFromChain(c) : null;
  }
  return data.menus.find((m) => m.id === target) || null;
}

function prepareTarget() {
  const base = targetMenu(pending.target);
  if (!base) {
    pending.suggestions = null;
    return;
  }
  const { suggestions, same } = suggestMerge(base.items, pending.menu.items);
  pending.suggestions = suggestions;
  pending.same = same;
  pending.ticked = new Set(suggestions.filter((s) => s.on).map((s) => s.id));
}

const SUGGESTION_TEXT = {
  add: (s) => `Add <b>${esc(s.name)}</b>${s.to != null ? ` at ${money(s.to)}` : ''}${s.item.check ? ' <em class="chk">check</em>' : ''}`,
  'fill-price': (s) => `Price for <b>${esc(s.name)}</b>: ${money(s.to)}`,
  'fill-kcal': (s) => `kcal for <b>${esc(s.name)}</b>: ${fmt(s.to)}`,
  'price-differs': (s) => `<b>${esc(s.name)}</b>: yours ${money(s.from)}, page ${money(s.to)}. Replace yours?`,
};

function renderImporter() {
  const el = $('importer');
  if (!pending) {
    el.innerHTML = '';
    return;
  }
  if (pending.error) {
    el.innerHTML = `<div class="import"><h3>📥 Import</h3><p>${esc(pending.error)}</p><button type="button" class="ghost small" data-imp="dismiss">OK</button></div>`;
    return;
  }
  const { menu, target } = pending;
  const label = menu.capture ? captureLabel(menu.capture) : 'From a file';
  const savedChains = new Set(data.menus.filter((m) => m.chain).map((m) => m.chain));
  const opts = [
    ['new', `New menu: ${menu.name}`],
    ...data.menus.map((m) => [m.id, `Into ${m.name || 'My menu'}`]),
    ...chains.filter((c) => !savedChains.has(c.id)).map((c) => [`chain:${c.id}`, `Into ${c.name} (adds its nutrition)`]),
  ];
  let body;
  if (!pending.suggestions) {
    const toCheck = menu.items.filter((it) => it.check).length;
    body = `<p class="hint">Adds a new menu with ${menu.items.length} item${menu.items.length === 1 ? '' : 's'}${toCheck ? `, ${toCheck} marked to check` : ''}.</p>`;
  } else {
    const base = targetMenu(target);
    const mixed = base?.capture && menu.capture && base.capture.priceContext !== menu.capture.priceContext;
    body = `${mixed ? `<p class="warn">This menu has ${esc(base.capture.priceContext)} prices; the page's are ${esc(menu.capture.priceContext)}. Mixing them makes the ranking lie.</p>` : ''}
      ${
        pending.suggestions.length
          ? `<ul class="suggest">${pending.suggestions
              .map(
                (s) => `<li class="${s.kind}"><label><input type="checkbox" data-sug="${esc(s.id)}"${pending.ticked.has(s.id) ? ' checked' : ''} /> <span>${SUGGESTION_TEXT[s.kind](s)}</span></label></li>`,
              )
              .join('')}</ul>`
          : '<p class="hint">Nothing new: everything already matches.</p>'
      }
      ${pending.same ? `<p class="hint">${pending.same} already match${pending.same === 1 ? 'es' : ''}.</p>` : ''}`;
  }
  const f = pending.fees;
  const feeRow = f
    ? `<label class="fee-row"><input type="checkbox" data-imp="fees"${pending.feeOn ? ' checked' : ''} /> Use the page's fees for Delivery total: ${[
        f.to.fee != null && `fee ${money(f.to.fee)}`,
        f.to.servicePct != null && `service ${f.to.servicePct}%`,
        f.to.taxPct != null && `tax ${f.to.taxPct}%`,
      ]
        .filter(Boolean)
        .join(', ')}</label>`
    : '';
  el.innerHTML = `<div class="import">
    <h3>📥 ${esc(menu.name)} <span class="count">${menu.items.length} items</span></h3>
    <p class="hint">${esc(label)}. Nothing changes until you press Apply.</p>
    <label class="target"><span>Put it</span><select data-imp="target">${opts
      .map(([v, t]) => `<option value="${esc(v)}"${v === target ? ' selected' : ''}>${esc(t)}</option>`)
      .join('')}</select></label>
    ${body}
    ${feeRow}
    <div class="row-buttons"><button type="button" data-imp="apply">Apply</button><button type="button" class="ghost" data-imp="dismiss">Dismiss</button></div>
  </div>`;
}

function clearHash() {
  if (location.hash.startsWith('#import=')) history.replaceState(null, '', location.pathname + location.search);
}

function applyImport() {
  const { menu, target } = pending;
  if (target === 'new') {
    const saved = { name: menu.name, items: menu.items.map((it) => ({ ...it })) };
    if (menu.capture) saved.capture = menu.capture;
    data = putMenu(data, saved).data;
  } else {
    const base = targetMenu(target);
    const items = applySuggestions(base.items, pending.suggestions, pending.ticked);
    data = putMenu(data, { ...base, items, ...(menu.capture ? { capture: menu.capture } : {}) }).data;
  }
  if (pending.fees && pending.feeOn) data.settings = { ...data.settings, ...pending.fees.to, delivery: true };
  persist();
  pending = null;
  clearHash();
  renderAll();
  renderImporter();
}

$('importer').addEventListener('change', (e) => {
  if (!pending || pending.error) return;
  const t = e.target;
  if (t.dataset.imp === 'target') {
    pending.target = t.value;
    prepareTarget();
    renderImporter();
  } else if (t.dataset.imp === 'fees') pending.feeOn = t.checked;
  else if (t.dataset.sug) {
    if (t.checked) pending.ticked.add(t.dataset.sug);
    else pending.ticked.delete(t.dataset.sug);
  }
});
$('importer').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-imp]');
  if (!b) return;
  if (b.dataset.imp === 'apply') applyImport();
  else {
    pending = null;
    clearHash();
    renderImporter();
  }
});

$('import-btn').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 2_000_000) return startImport({ error: 'That file is too big to be a menu.' });
  startImport(readMenu(await file.text()));
});

$('export-btn').addEventListener('click', () => {
  const m = current();
  if (!m) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([encodeMenu(m)], { type: 'application/json' }));
  a.download = `goldenmunch-${(m.name || 'menu').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  $('io-msg').textContent = 'Saved as a file. Open it on another device with "Import file".';
});

$('link-btn').addEventListener('click', async () => {
  const m = current();
  if (!m) return;
  const link = `${location.origin}${location.pathname}#import=${encodeLink(m)}`;
  try {
    await navigator.clipboard.writeText(link);
    $('io-msg').textContent = 'Link copied. Open it on your phone or PC to import this menu (the menu is in the link itself; no server sees it).';
  } catch {
    $('io-msg').textContent = 'Could not copy the link here: use Export instead.';
  }
});

window.addEventListener('hashchange', () => startImport(readLink(location.hash)));

// ---------- start ----------

fetch('data/chains.json')
  .then((r) => r.json())
  .then((d) => {
    chains = d.chains;
  })
  .catch(() => {
    chains = [];
  })
  .finally(() => {
    renderAll();
    startImport(readLink(location.hash));
  });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
