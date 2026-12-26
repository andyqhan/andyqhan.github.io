# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Preview

```bash
# Build the site (requires Python 3, pandoc, pyyaml)
python3 build.py

# Dev server with live reload (recommended) — watches src/ + content/,
# rebuilds on save, and reloads connected browsers. Serves no-cache.
python3 dev.py            # then open http://localhost:8000

# Plain preview (no rebuild/reload) — also a real HTTP server, because the
# page fetch()es JSON/HTML fragments at runtime; file:// blocks that for CORS.
cd dist && python3 -m http.server 8000
```

`dev.py` rebuilds and reloads automatically, so no manual step is needed
while it runs. If you instead use the plain `http.server`, re-run
`python3 build.py` after edits and **hard-reload** the browser
(Cmd+Shift+R on Chrome, Cmd+Option+R on Safari) — it doesn't send no-cache
headers, so the browser will otherwise keep serving the previous
`rolls.json` etc.

Live reload works via a tiny `EventSource('/__livereload')` snippet in
`index.html`; that endpoint only exists under `dev.py`, so it's a harmless
no-op in production (GitHub Pages).

The build script cleans `dist/`, copies `src/` into `dist/`, converts content (org→HTML via pandoc, YAML→JSON), writes `dist/content/manifest.json`, and bakes a plain-HTML copy of every section into `dist/index.html`.

That static copy (`STATIC_SECTIONS` in `build.py`, hidden by `.static-content` in `shell.css`) exists so AI fetch tools and crawlers that don't run JS can read the site. It is generated from the same content files, but the markup is separate from `renderers.js`: if a content file gains a new field, update both. Sections without a nav tile in `index.html` are left out of it (currently `lifecal`, which is unlinked but still works at `#lifecal`).

**Font subsetting** (only needed if source fonts change):
```bash
# Requires fonttools: pip install fonttools brotli
python3 fonts/subset.py
```

## Architecture

Two-layer design with clean separation:

**Shell** (`src/`): The outer terminal-style UI — hand-crafted HTML/CSS/JS, copied as-is to `dist/`. Uses hash routing (`#about`, `#blog`, etc.). Grid layout collapses to sidebar + content pane when a section is active.

**Content** (`content/`): Authored in org-mode (prose) or YAML (data), processed at build time. Content knows nothing about the shell.

### JS modules (ES modules, loaded from `src/js/main.js`):
- `main.js` — entry point: hash routing, click handlers, wires layout to content loading
- `layout.js` — toggles `shell--active` / `block--active` CSS classes
- `content-loader.js` — fetches `manifest.json` on init, loads section content on demand (with cache); calls `initSlot` after the about section renders
- `renderers.js` — per-section render functions (`renderAbout`, `renderBlog`, `renderPotd`); returns HTML strings
- `slot-machine.js` — the favorites picker on the About page; reads `content/about/rolls.json`, animates an append-only reel into an item drawn from a shuffled deck (no repeats until every item has come up)

### CSS layers (`src/css/`):
- `tokens.css` — design tokens, font-face declarations, Ristretto-inspired color palette
- `shell.css` — window chrome, grid, blocks, content pane, transitions
- `content.css` — section-specific styles (potd, blog, favorites slot machine)
- `responsive.css` — mobile (<768px) and tablet breakpoints

### Adding a new section:
1. Add a directory under `content/` with org or YAML files
2. Add a renderer function in `renderers.js` and register it in the `renderers` map
3. Add a static renderer to `STATIC_SECTIONS` in `build.py` (the build fails without one)
4. Add a `<a class="block">` to `index.html`

## Design Language

Terminal-meets-humanist aesthetic inspired by Monokai Pro (Filter Ristretto). Shell uses Operator Pro (variable-pitch monospace); content pane uses Cardo (serif) on a textured paper background. Blocks have thick colored borders with Ristretto accent colors. Minimal animation — hover interactions, blinking cursor, layout transitions only.

## Deployment

GitHub Actions (`.github/workflows/deploy.yml`) runs on push to `main`: installs pandoc + pyyaml, runs `build.py`, deploys `dist/` to GitHub Pages.
