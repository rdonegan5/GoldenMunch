// GoldenMunch Reader, service worker. Decides when to read, runs one read at a time, and keeps
// each tab's result in chrome.storage.session (memory only, gone when the browser closes).
//
// Auto-read (off by default) reads a page once per page view, only when:
//   the tab is the one on screen, the page is http(s), not a checkout/cart/account/order page,
//   the site is not switched off, and the text looks like a menu.
// The screenshot is used for the one model call and then dropped; nothing is stored or sent
// anywhere except to Ollama on this PC.
import { buildCapture, mergeCaptures, isDeniedUrl, looksLikeMenu, redact } from './lib/capture.js';
import { extractWithFallback, isLocalUrl, DEFAULT_OLLAMA } from './lib/ollama.js';

const DEFAULTS = {
  autoRead: false,
  keepAutoOn: false,
  disabledHosts: [],
  ollamaUrl: DEFAULT_OLLAMA,
  model: '',
  useScreenshot: true,
  appUrl: 'https://rdonegan5.github.io/GoldenMunch/',
};

const settings = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) });
const tabKey = (tabId) => `tab:${tabId}`;
const pageKey = (url) => String(url).split('#')[0];
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

// ---------- badge ----------

async function refreshBadge() {
  const { autoRead } = await settings();
  await chrome.action.setBadgeBackgroundColor({ color: autoRead ? '#4f9d4a' : '#8a7353' });
  await chrome.action.setBadgeText({ text: autoRead ? 'ON' : '' });
  await chrome.action.setTitle({ title: autoRead ? 'GoldenMunch Reader: auto-read ON (local only)' : 'GoldenMunch Reader: auto-read off' });
}

async function tabBadge(tabId, text, color = '#e07b00') {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {} // tab closed
}

// ---------- page side ----------

async function inPage(tabId, func, args = []) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res?.result;
}
const indicator = (tabId, state, text) =>
  inPage(tabId, (s, t) => globalThis.__goldenMunch.show(s, t), [state, text]).catch(() => {});

// ---------- the queue: one read at a time (a local model is heavy) ----------

let queue = Promise.resolve();
const enqueue = (job) => (queue = queue.then(job, job));

// Chrome may stop an idle service worker after 30 s; a model call can take longer.
function keepAlive() {
  const t = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  return () => clearInterval(t);
}

async function setStatus(tabId, patch) {
  const key = tabKey(tabId);
  const prev = (await chrome.storage.session.get(key))[key] || {};
  await chrome.storage.session.set({ [key]: { ...prev, ...patch, at: Date.now() } });
}

async function readTab(tabId, { auto }) {
  const s = await settings();
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  if (!tab.url || isDeniedUrl(tab.url)) {
    await setStatus(tabId, { status: 'skipped', message: 'GoldenMunch never reads checkout, cart, account, order or sign-in pages.' });
    return;
  }
  if (auto && (!s.autoRead || s.disabledHosts.includes(hostOf(tab.url)) || !tab.active)) return;

  const stop = keepAlive();
  try {
    await chrome.storage.session.set({ [`seen:${tabId}`]: pageKey(tab.url) }); // counts as this page view's read
    await setStatus(tabId, { status: 'reading', message: 'Reading this page…', url: pageKey(tab.url) });
    await tabBadge(tabId, '…');
    await indicator(tabId, 'reading', 'Reading this menu…');

    let page = await inPage(tabId, () => globalThis.__goldenMunch.read());
    let check = looksLikeMenu(page.text);
    if (!check.ok && auto) {
      // Menus on delivery apps load after the page does: look once more, a bit later.
      await new Promise((r) => setTimeout(r, 3500));
      page = await inPage(tabId, () => globalThis.__goldenMunch.read());
      check = looksLikeMenu(page.text);
    }
    if (!check.ok && auto) {
      await setStatus(tabId, { status: 'not-menu', message: `Not read: ${check.reason}.` });
      await tabBadge(tabId, '');
      await indicator(tabId, 'hide');
      return;
    }
    if (isDeniedUrl(page.url)) {
      // The page moved to a denied address meanwhile.
      await setStatus(tabId, { status: 'skipped', message: 'GoldenMunch never reads checkout, cart, account, order or sign-in pages.' });
      await tabBadge(tabId, '');
      await indicator(tabId, 'hide');
      return;
    }

    // Screenshot of what is on screen, only if this tab is still the visible one.
    let image = null;
    if (s.useScreenshot) {
      try {
        const now = await chrome.tabs.get(tabId);
        if (now.active) {
          const dataUrl = await chrome.tabs.captureVisibleTab(now.windowId, { format: 'jpeg', quality: 60 });
          image = dataUrl.slice(dataUrl.indexOf(',') + 1);
        }
      } catch {
        image = null;
      }
    }

    const text = redact(page.text);
    const base = isLocalUrl(s.ollamaUrl) ? s.ollamaUrl : DEFAULT_OLLAMA;
    const model = await extractWithFallback({ base, preferred: s.model, text, image });
    image = null; // dropped: never stored

    const capture = buildCapture({ url: page.url, title: page.title, heading: page.heading, text }, model.error ? { error: model.error } : model);
    const key = tabKey(tabId);
    const prev = (await chrome.storage.session.get(key))[key];
    const samePage = prev?.capture && prev.url === pageKey(page.url);
    const merged = samePage ? mergeCaptures(prev.capture, capture, prev.removed || []) : capture;
    const n = merged.items.length;
    const toCheck = merged.items.filter((it) => it.check).length;
    await chrome.storage.session.set({
      [key]: {
        status: 'done',
        url: pageKey(page.url),
        capture: merged,
        removed: samePage ? prev.removed || [] : [],
        modelError: model.error || null,
        message: n ? `Found ${n} item${n === 1 ? '' : 's'}${toCheck ? `, ${toCheck} to check` : ''}.` : 'No priced items found on this view.',
        at: Date.now(),
      },
    });
    await tabBadge(tabId, n ? String(n) : '0', n ? '#e07b00' : '#8a7353');
    await indicator(tabId, 'done', n ? `Found ${n} item${n === 1 ? '' : 's'} · open GoldenMunch in the toolbar` : 'No priced items on this view');
  } catch (e) {
    await setStatus(tabId, { status: 'error', message: `Could not read this page: ${e.message}` });
    await tabBadge(tabId, '!', '#e8553a');
    await indicator(tabId, 'hide');
  } finally {
    stop();
  }
}

// ---------- auto-read triggers ----------

const seen = async (tabId, url) => {
  const k = `seen:${tabId}`;
  const prev = (await chrome.storage.session.get(k))[k];
  if (prev === pageKey(url)) return true;
  await chrome.storage.session.set({ [k]: pageKey(url) });
  return false;
};

const pending = new Map();
function maybeAuto(tabId, url, delay = 1500) {
  clearTimeout(pending.get(tabId));
  pending.set(
    tabId,
    setTimeout(async () => {
      pending.delete(tabId);
      const s = await settings();
      if (!s.autoRead || !url || isDeniedUrl(url) || s.disabledHosts.includes(hostOf(url))) return;
      if (await seen(tabId, url)) return; // once per page view
      enqueue(() => readTab(tabId, { auto: true }));
    }, delay),
  );
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!tab.active) return;
  if (info.status === 'complete' || info.url) maybeAuto(tabId, tab.url, info.url ? 2500 : 1500); // info.url: in-app navigation
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') maybeAuto(tabId, tab.url);
  } catch {}
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([tabKey(tabId), `seen:${tabId}`]));

// ---------- messages from the popup and the page pill ----------

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === 'read') {
      enqueue(() => readTab(msg.tabId, { auto: false }));
      reply({ ok: true });
    } else if (msg.type === 'disable-site') {
      // From the page pill: only accept it for the sender's own site.
      const host = sender.tab ? hostOf(sender.tab.url) : msg.host;
      const s = await settings();
      if (host && !s.disabledHosts.includes(host)) await chrome.storage.local.set({ disabledHosts: [...s.disabledHosts, host] });
      reply({ ok: true });
    } else reply({ ok: false });
  })();
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.autoRead) refreshBadge();
});

// Auto-read starts off in every new browser session unless the user chose to keep it on.
chrome.runtime.onStartup.addListener(async () => {
  const s = await settings();
  if (!s.keepAutoOn && s.autoRead) await chrome.storage.local.set({ autoRead: false });
  refreshBadge();
});
chrome.runtime.onInstalled.addListener(refreshBadge);
