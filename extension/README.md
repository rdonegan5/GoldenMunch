# GoldenMunch Reader (browser extension, MVP)

Reads the menu, prices and fees on the food page you're looking at and hands them to
GoldenMunch as a priced menu. It runs on your PC only: the page text (and, if you allow it, a
screenshot of what's on screen) goes to **Ollama on this PC**, and nowhere else.

Desktop Chrome or Edge (Manifest V3). Phones can't run extensions.

## Install (5 minutes)

1. **Ollama.** Install it from ollama.com, then pull one vision model (it reads the screenshot)
   and, if you like, a small text model as a fallback:
   ```
   ollama pull qwen2.5vl:7b      # or gemma3:4b / llama3.2-vision on a smaller PC
   ollama pull llama3.2:3b       # optional text-only fallback
   ```
2. **Let the extension talk to Ollama.** Ollama turns away requests from browser extensions
   unless told otherwise. Set this once, then quit Ollama (tray icon → Quit) and start it again:
   ```
   setx OLLAMA_ORIGINS "chrome-extension://*"
   ```
   (PowerShell or cmd, Windows. macOS: `launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"`.)
   Without this, the Reader still works using its text rules only, and says so.
3. **Load the extension.** Open `chrome://extensions` (or `edge://extensions`), switch on
   **Developer mode**, click **Load unpacked** and choose this `extension` folder.
   Pin **GoldenMunch Reader** to the toolbar.
4. Open the Reader, expand **Settings**, press **Test Ollama**. It should say which model it will use.

## Use it

- **Read this page now:** reads the current page once.
- **Auto-read menu pages** (off by default, and off again after a browser restart unless you
  tick "Keep auto-read on"): each menu page you open is read once. A yellow pill on the page says
  when it is reading; the toolbar badge says **ON**, then how many items it found.
- **Off here** (on the pill) or **Auto-read on this site** (in the popup) switches a site off.
- Check the table: yellow rows are "check me" (the price wasn't in the page text, it was a
  "From $" price, or a was/now price). Fix or delete rows, set the restaurant name and what kind
  of prices they are (delivery-app prices are marked up; don't mix them with in-store ones).
- **Send to GoldenMunch** opens the app with the menu in the link (`#import=...`; the part after
  `#` never reaches a server). GoldenMunch then shows what it would add or fill in: new items and
  empty prices/kcal are ticked; a price that differs from one you typed is *not* ticked. Nothing
  changes until you press Apply. Long menus go as a file instead: **Import file** in the app.
- Scrolled further down a long menu? Press **Read this page now** again; new items are added,
  your edits and deletions are kept.

For local testing, set **GoldenMunch address** to `http://localhost:5186/` (run `npm start` in
the repo) and open the test page `http://localhost:5186/test/fixtures/sample-menu.html`.

## What it will and won't do

- Reads only the page you're on, as far as it has loaded. It never scrolls, clicks, follows links
  or opens other pages, and it never reads checkout, cart, account, order, sign-in or address pages.
- Removes your address, phone, e-mail and card-like numbers from the text before the model sees it.
- The screenshot is used for one model call and dropped. Results live in the browser's session
  memory (gone when you close it) until you send them to GoldenMunch. No telemetry.
- The Ollama address must be on this PC (`localhost` / `127.0.0.1`); anything else is refused.

**Terms of service.** DoorDash's and Uber's terms ban robots and scraping, and GrubHub's and
Toast's haven't been read yet. The Reader only saves what you're looking at, for your own use, and
shares nothing, but that is your call: the popup shows a warning on those sites. Not legal advice.
Keep it a personal, unpacked extension (no store listing).

## How it works

```
page text (innerText) ──redact──┬──> text rules ─────────────┐
screenshot (optional) ──────────┴──> Ollama vision model ──> check model prices against the text
                                                             └─> merge with rules items ──> Capture
Capture ──> GoldenMunch menu { name, items[], capture, fees } ──> #import= link or JSON file
```

- `lib/capture.js`: text rules, privacy filters, model prompt/schema, checking the model against
  the page text, Capture → menu mapping, the hand-off link. Pure; tested in `test/capture.test.js`.
- `lib/ollama.js`: model choice (vision first, text fallback) and the local-only calls.
- `background.js`: when to read, one read at a time, badge; `content.js`: page text and the pill;
  `popup.*`: switches, the editable table and the hand-off.
- The app side is `src/menu-io.js` (tested in `test/menu-io.test.js`).

Icons are drawn by `npm run icons` (in the repo root).
