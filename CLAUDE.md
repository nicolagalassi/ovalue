# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **⚠️ Read [`AGENTS.md`](./AGENTS.md) before building any OGame-facing feature.** It
> contains the OGame Origin team's hard compliance rules for third-party tools
> (no automation, no scheduling, no auto-refresh/polling, no auto-registered alarms,
> no direct probing, no imitating premium features, API-proxy usage, toleration
> requirements, and a pre-submission self-audit checklist). These are non-negotiable
> constraints: a tool that breaks them is rejected by the review team. When a request
> conflicts with `AGENTS.md`, follow `AGENTS.md`.
>
> **📡 See [`API-NOTES.md`](./API-NOTES.md) for the usable OGame API map** — the public
> API (Level 1), report/stats endpoints (Level 2), and in-game AJAX endpoints (Level 3),
> each annotated with its compliance constraint at the point of use, plus the already-
> hydrated data-layer inventory and the "add a lightweight feature" operating rule.

## Commands

```bash
npm run dev        # Vite dev server
npm run build      # Production build (outputs to dist/)
npm run preview    # Preview the built app locally
npm run exporter:sync  # Copy shared formulas/check/texts from src/ into the exporter userscript
npm test           # Vitest: formulas, exporter, i18n, build weight and SEO
```

## Architecture Overview

OValue is a **Vue 3 SPA** built with Vite that provides OGame (browser game) tools: mine production calculator, pack exchange optimizer, shopping list builder, and production planner.

**No Vuex / Pinia** — state is managed entirely via a single composable (`src/composables/useProfiles.js`) that wraps reactive `ref`s and persists to `localStorage`. Cross-tab sync is handled via `StorageEvent`. All views import from this composable to read and mutate profiles.

## Key Files

| File | Role |
|---|---|
| `src/composables/useProfiles.js` | Global state: profiles, active profile, known servers, localStorage persistence |
| `src/composables/useLanguage.js` | i18n: only the current language is loaded (async chunk); no fallback language |
| `src/composables/productionFormulas.js` | Metal production, crawlers, lifeform bonus (pure; shared with the exporter) |
| `src/composables/useOgameFormulas.js` | The formulas above plus lifeform costs, as used by the views |
| `src/composables/productionCheck.js` + `productionCauses.js` | Why OGame's real production differs, and the texts for it (shared with the exporter) |
| `scripts/sync-exporter.js` | Generates the shared block inside the userscript: run `npm run exporter:sync` after editing a shared module or its texts, never edit the block by hand |
| `src/data/ogame_db.js` | Complete OGame item/building/research database (~25 KB) |
| `src/router.js` | Lazy-loaded routes with meta title/description, canonical and scroll-to-top |
| `src/App.vue` | Root component — contains `MAINTENANCE_MODE` flag (line ~11) |
| `scripts/prerender.js` + `src/entry-server.js` | Build step: one HTML per route, `404.html`, `shell.html` (service worker), sitemap, robots |
| `src/composables/exporterBridge.js` | Loads the exporter importer only when there is data to import |
| `src/composables/useStrategy.js` | Production planner: greedy simulator, spending-goal mode, plan progress helpers |
| `util/OValue_Exporter_v3.user.js` | Userscript that exports player data from OGame into a format importable by the app |

## Profile Data Shape

Each profile holds sub-objects per tool:

```js
{
  name: string,
  lastSync: timestamp,
  production: { settings, planets[], daily },
  packExchange: { settings, stock, queue[] },
  shoppingList: { cart[], activeEvent }
}
```

Default factories for each sub-object are exported from `useProfiles.js` (`createDefaultProductionData`, etc.).

## i18n

Four locale files live in `src/locales/`: `it.json` (primary), `en.json`, `de.json`, `fr.json`. All four are complete and there is no fallback, so add every new key to all four files (`tests/i18n.test.js` enforces it, and rejects unused keys); use the existing key naming pattern (e.g., `lbl_*` for labels, `btn_*` for buttons, `msg_*` for messages). `lbl_dm` is the shared key for Dark Matter / Officer / Dark Matter related labels.

## Routing

Routes are lazy-loaded in `src/router.js`. Each route has a `meta.title` and `meta.description` used for `document.title` and `<meta name="description">` updates. When adding a new view, register it here with the same lazy-import pattern: prerendered HTML and sitemap follow from it. Components also render in Node at build time, so guard `window`/`localStorage` outside `onMounted`, and send `<Teleport>` to `#teleports`, never to `body`.

## UI Theme

Tailwind custom theme defined in `tailwind.config.js` under `colors.ogame.*`:

| Token | Value | Use |
|---|---|---|
| `ogame-bg` | `#070c18` | Page background |
| `ogame-panel` | `#0d1525` | Cards/panels |
| `ogame-surface` / `ogame-raised` | `#0a101e` / `#131d31` | Inputs, inner cards / active element |
| `ogame-line` | `#1e293b` | Panel borders |
| `ogame-accent` | `#00f0ff` | Primary cyan neon |
| `ogame-success` | `#00ff9d` | Positive values |
| `ogame-danger` | `#ff2a6d` | Errors/destruction |
| `ogame-warning` | `#ffb800` | Gold/warnings |
| `ogame-dm` | `#9d00ff` | Dark Matter purple |
| `ogame-text` | `#e2e8f0` | Body text |

All new components should use these tokens rather than raw color values.

## Maintenance Mode

`MAINTENANCE_MODE` is a constant at the top of `src/App.vue`. When `true`, the app shows `MaintenanceView` instead of the router outlet. Toggle it to `false` during development to access the full app.

## Util Scripts

`util/` contains standalone userscripts and Node helpers that are not part of the Vue build:

- `OValue_Exporter_v3.user.js` — browser userscript injected into OGame pages to extract player data
- `ogame_shop_data.json` — shop item price reference data

These are versioned alongside the app but built/deployed separately.
