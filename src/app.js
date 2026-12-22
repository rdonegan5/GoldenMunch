// GoldenMunch UI: pick or type a menu, tune the ranking, see the best picks. Everything stays in this browser.
import { rankMenu, parseMenu, menuFromChain } from './rank.js?v=202612220334';
import { load, save, putMenu, removeMenu } from './store.js?v=202612220334';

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
  $('source').innerHTML = src
    ? `Nutrition: <a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.title)}</a>, checked ${esc(src.checked)}. Add your local prices.`
    : cur
      ? 'Your own menu. Saved on this device.'
      : 'Pick a chain or start your own.';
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
      (it, i) => `<div class="item" data-i="${i}">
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

// ---------- start ----------

fetch('data/chains.json')
  .then((r) => r.json())
  .then((d) => {
    chains = d.chains;
  })
  .catch(() => {
    chains = [];
  })
  .finally(renderAll);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
