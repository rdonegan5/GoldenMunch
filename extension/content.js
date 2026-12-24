// GoldenMunch Reader, page side. Injected only when a read starts (never on its own), it does
// two things: hands back the page's rendered text, and shows a clear "reading" pill on the page.
// It never scrolls, clicks, follows links or fetches anything.
(() => {
  if (globalThis.__goldenMunch) return;

  let host = null;
  let hideTimer = null;

  function pill() {
    if (host && document.documentElement.contains(host)) return host.shadowRoot;
    host = document.createElement('goldenmunch-reader');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; right: 16px; bottom: 16px;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      .p { font: 700 13px/1.3 ui-rounded, 'Segoe UI', system-ui, sans-serif; color: #3b2a12; background: #ffc933;
           border: 2px solid #f0a500; border-radius: 999px; padding: 8px 12px 8px 10px; display: flex; gap: 8px;
           align-items: center; box-shadow: 0 2px 0 #f0a500, 0 8px 20px -8px rgba(0,0,0,.35); max-width: 360px; }
      .p.done { background: #fffdf6; }
      .p.off { background: #fff; border-color: #f1dfb2; box-shadow: none; }
      .dot { width: 10px; height: 10px; border-radius: 50%; background: #e8553a; flex: none; animation: b 1s infinite alternate; }
      .done .dot, .off .dot { animation: none; background: #4f9d4a; }
      .off .dot { background: #8a7353; }
      @keyframes b { from { opacity: 1 } to { opacity: .25 } }
      .t { flex: 1; }
      .t small { display: block; font-weight: 600; color: #8a7353; }
      button { all: unset; cursor: pointer; font-weight: 800; color: #e07b00; padding: 0 2px; }
      button:focus-visible { outline: 2px solid #3b2a12; border-radius: 4px; }
    </style>
    <div class="p" role="status" aria-live="polite"><span class="dot"></span>
      <span class="t"><span class="msg"></span><small>GoldenMunch · stays on this PC</small></span>
      <button class="stop" title="Never auto-read this site">Off here</button>
      <button class="x" title="Hide" aria-label="Hide">✕</button></div>`;
    root.querySelector('.x').addEventListener('click', () => host.remove());
    root.querySelector('.stop').addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'disable-site', host: location.hostname });
      show('off', 'Auto-read is off for this site');
    });
    document.documentElement.appendChild(host);
    return root;
  }

  function show(state, text) {
    clearTimeout(hideTimer);
    if (state === 'hide') {
      host?.remove();
      return;
    }
    const root = pill();
    root.querySelector('.p').className = `p ${state}`;
    root.querySelector('.msg').textContent = text;
    root.querySelector('.stop').hidden = state === 'off';
    if (state !== 'reading') hideTimer = setTimeout(() => host?.remove(), 6000);
  }

  function read() {
    const h1 = document.querySelector('h1');
    return {
      url: location.href,
      title: document.title,
      heading: h1 ? h1.innerText.trim().slice(0, 120) : '',
      // innerText = the rendered text (hidden elements left out), as far as the page has loaded it.
      text: (document.body?.innerText || '').slice(0, 60000),
    };
  }

  globalThis.__goldenMunch = { read, show };
})();
