# GoldenMunch

Most food for your money. Type or paste a menu (or pick a chain), add your local prices, and see what gives the most calories and protein per dollar.

Live: https://rdonegan5.github.io/GoldenMunch/

## What it does

- **Rank** items by calories per $ and protein per $, with a slider that blends the two (a percentile rank of each, mixed).
- **Limits:** min protein, max calories. Items that miss are listed, not lost.
- **Delivery total:** add a delivery fee, service % and tax % to see the real cost of ordering each item.
- **Filling score:** a rough 0–100 guess from protein share of calories, fibre per 100 kcal, sugar (added sugar when the chain lists it) and fat density. It is a heuristic, not a measured satiety index.
- **Chains:** McDonald's, Chipotle, Taco Bell, Chick-fil-A and Subway, from each chain's own US nutrition info (source and date shown in the app and in `data/chains.json`). Prices are left out on purpose: they vary by place and app, so you add yours.
- **Saved menus** stay in this browser (localStorage). No accounts, nothing sent anywhere.
- **Import / export:** move a menu between devices as a JSON file or a link (the menu travels in the link's `#` part, which no server sees). Importing into a saved menu shows suggestions first: new items and empty prices are ticked, a price that differs from yours is not, and nothing changes until you press Apply.
- **GoldenMunch Reader** (desktop Chrome/Edge extension, in `extension/`): reads the menu and prices on the food page you're viewing, on your PC with a local Ollama model, and sends them to the app. Install guide: [extension/README.md](extension/README.md).

## Develop

Static site, no build. Needs Node 18+ only for the local server and tests.

```
npm start        # http://localhost:5186 in its own window (or double-click "Start GoldenMunch.bat")
npm test         # node --test: ranking, parsing, chain data, storage, version stamps, import/export, the Reader's capture
npm run stamp    # run before every commit that changes index.html, style.css or src/*.js
npm run icons    # redraw the PNG icons
```

The pure logic is in `src/rank.js` (ranking, filling score, menu parsing) and `src/store.js` (saved menus). `src/app.js` is the UI.

## Deploy

GitHub Pages from `main` (root). Pushing to `main` deploys. Every local file reference carries a `?v=` stamp so Pages' 10-minute cache never mixes old and new files.
