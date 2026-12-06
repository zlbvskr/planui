<div align="center">
  <img src="public/favicon.svg" width="64" height="64" alt="PlanUI logo" />
  <h1>PlanUI</h1>
  <p><strong>Local-first personal operating system powered by a Mission Dependency Graph and OLED Monochrome Bento UI.</strong></p>
  <p>Time-blocking · Deterministic mission graph · Project lifecycle modes · Strategy & Balance Wheel · Offline PWA</p>

  <p>
    <strong>English</strong> · <a href="README.uk.md">Українська</a>
  </p>

  <p>
    <a href="https://zlbvskr.github.io/planui/">
      <img src="https://img.shields.io/badge/Live_Demo-Launch_App-F2F2F5?style=for-the-badge&labelColor=111113" alt="Live Demo" />
    </a>
    <img src="https://img.shields.io/badge/Architecture-Local--First_PWA-18181D?style=for-the-badge&labelColor=111113" alt="Local-First PWA" />
    <img src="https://img.shields.io/badge/React-19.3-18181D?style=for-the-badge&labelColor=111113" alt="React 19.3" />
    <img src="https://img.shields.io/badge/TypeScript-7.0-18181D?style=for-the-badge&labelColor=111113" alt="TypeScript 7.0" />
    <img src="https://img.shields.io/badge/Dexie-IndexedDB-18181D?style=for-the-badge&labelColor=111113" alt="Dexie IndexedDB" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-18181D?style=for-the-badge&labelColor=111113" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="https://zlbvskr.github.io/planui/"><strong>Launch Live App</strong></a> ·
    <a href="#why-planui">Why PlanUI</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#modules">Modules</a> ·
    <a href="#privacy-sync-and-ai">Privacy &amp; AI</a> ·
    <a href="#tech-stack">Tech Stack</a> ·
    <a href="#quick-start">Quick Start</a>
  </p>
</div>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark-day.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/desktop-light-day.png" />
  <img src="docs/screenshots/desktop-dark-day.png" width="100%" alt="PlanUI 3-column OLED Monochrome Bento desktop interface showing navigation rail, day timeline, routines, and Ready focus panel (Ukrainian UI)" />
</picture>

<br />

**PlanUI** unifies daily time-blocking, routines, shift calendars, dependency-driven project execution, strategic goals, a Wheel of Life balance tracker, and savings-backed wishlists into a single installable Progressive Web App. Every screen runs instantaneously off browser IndexedDB with zero telemetry, zero noise, and deterministic execution state.

---

## Why PlanUI

- **Mission Dependency Graph — Zero Fake Gamification**: No XP, no streaks, no badges, and no subjective task energy filters. Pure domain graph logic computes `available`, `waiting`, `locked`, and `done` states, `unlockImpact` priority scores, and critical paths on the fly.
- **Soft Lock Execution Discipline**: Blocked steps automatically stay out of your daily **Ready** focus list while project lifecycle modes (`Active`, `Limited`, `Queued`, `Frozen`, `Completed`) gate capacity. When real life changes order, you can still execute a locked step early with explicit confirmation.
- **True OLED Dark + Monochrome Light Bento UI**: Built around a `#000000` pure black OLED canvas, `#0D0D10` floating surfaces, hairline borders, zero nested cards, zero decorative gradients, and bundled offline **Onest Variable** typography with `tabular-nums`.
- **3-Column Desktop Workstation & Ergonomic Mobile PWA**: Desktop scales into a persistent navigation rail, live center canvas, contextual Right Inspector Rail, and `Ctrl/⌘ + K` instant Command Palette. Mobile adapts cleanly into bottom-sheet ergonomy and Workbox offline caching.
- **Local-First Sovereignty**: All 16 domain tables persist locally in IndexedDB (`Dexie`) with atomic multi-step Undo, portable JSON backup export/import, and a one-click **Clear Local Database** control in Settings. Works 100% offline with no account required.
- **Owner-Locked Cloud Sync & Opt-In BYOK Gemini AI**: Optional Google Sign-In syncs to single-owner `firestore.rules`, while the docked **Gemini Assistant** uses your own API key stored exclusively in `localStorage` and requires explicit **Apply** confirmation before mutating data.
- **Bilingual & DST-Safe by Design**: Instant switching between **Ukrainian** (`uk`) and **English** (`en`), `@js-temporal/polyfill` timezone/DST arithmetic for overnight shifts, and multi-currency tracking (`₴ UAH`, `$ USD`, `€ EUR`, `£ GBP`, `zł PLN`).

---

## Screenshots

> Screenshots below show the redesigned adaptive interface in Ukrainian (`uk`) mode; the complete English (`en`) dictionary ships out of the box and can be toggled in Settings.

### Dual Theme Architecture (`1440×900`)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-day.png" width="100%" alt="PlanUI Day workspace in OLED Dark theme with week strip, shift overlay, timeline, routines accordion, and Ready panel" /><br />
      <sub><strong>OLED Dark (Default)</strong> — <code>#000000</code> canvas, 3-column Bento layout &amp; live day timeline</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-light-day.png" width="100%" alt="PlanUI Day workspace in Monochrome Light theme with crisp paper cards and high-contrast typography" /><br />
      <sub><strong>Monochrome Light</strong> — <code>#F4F4F5</code> canvas &amp; crisp daylight paper contrast</sub>
    </td>
  </tr>
</table>

### Core Workspace Modules

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-projects.png" width="100%" alt="Projects screen with lifecycle mode filter pills, folder hierarchy, and summary counters in the right inspector" /><br />
      <sub><strong>Projects &amp; Mission Graph</strong> — Lifecycle modes, blockers, critical path &amp; inspector summary</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-month.png" width="100%" alt="Month calendar with color-coded work shifts including overnight 20:00–08:00 shift and upcoming events rail" /><br />
      <sub><strong>Month &amp; Overnight Shifts</strong> — Reusable shift patterns, overnight tracking &amp; events rail</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-goals.png" width="100%" alt="Strategy Goals view with horizontal timeline Gantt bars, area groupings, and deadline rail" /><br />
      <sub><strong>Strategy · Goals Timeline</strong> — Area-grouped roadmap bars, deadlines &amp; automated pace math</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-balance.png" width="100%" alt="Strategy Balance Wheel view with interactive life wheel, sphere ratings, and Focus On / Maintain chips" /><br />
      <sub><strong>Strategy · Balance Wheel</strong> — Interactive Wheel of Life, scores &amp; focus recommendations</sub>
    </td>
  </tr>
</table>

### Power Workflows & AI Assistant

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/desktop-dark-wishes.png" width="100%" alt="Wishes screen with nested folders, budget summaries, and seasonal filters" /><br />
      <sub><strong>Wishes &amp; Budgets</strong> — Folders, savings progress &amp; project unlocks</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/desktop-dark-cmdk.png" width="100%" alt="Global Command Palette triggered with Ctrl+K searching across tasks, projects, and goals" /><br />
      <sub><strong>Command Palette (<code>Ctrl/⌘ + K</code>)</strong> — Instant navigation across tasks, missions &amp; goals</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/desktop-dark-assistant.png" width="100%" alt="Docked 400px AI Assistant right drawer on OLED Dark desktop" /><br />
      <sub><strong>Docked AI Assistant</strong> — Context-aware BYOK Gemini drawer</sub>
    </td>
  </tr>
</table>

### Mobile PWA (`390×844`)

<p align="center">
  <img src="docs/screenshots/mobile-dark-day.png" width="240" alt="Mobile PWA Day view in OLED Dark with top routines bar, timeline, collapsible Ready sheet, and week strip" />
  <img src="docs/screenshots/mobile-dark-month.png" width="240" alt="Mobile PWA Month view with shift calendar and collapsible Events drawer" />
  <img src="docs/screenshots/mobile-light-day.png" width="240" alt="Mobile PWA Day view in Monochrome Light theme" />
</p>

---

## Modules

### Day & Ready
- Continuous **Day Timeline** with scheduled tasks, calendar events, shift interval overlays, current-time indicator, and **Jump to date**.
- **Routines** accordion supporting **Daily** and **Flexible weekly** cadences with visual completion progress.
- **Ready** focus queue surfacing unblocked (`available`), active-mode tasks with `unlockImpact` priority badges, background/optional task toggle, and drag-and-drop scheduling straight onto the timeline.
- Desktop **Right Inspector Rail** for editing task title, schedule, duration, dependencies, and subtasks without leaving your current view.

### Month & Shifts
- Full **Month Calendar** showing timed, all-day, and recurring **Events**.
- Reusable **Shift Templates** (including **Overnight** cross-midnight shifts handled safely via `Temporal`).
- Quick upcoming events panel integrated into the desktop right rail and mobile bottom drawer.

### Projects & Mission Graph
- Nested **Folder → Project → Stage → Task** hierarchy with live dependency state evaluation (`available`, `waiting`, `locked`, `done`), computed exclusively in pure domain functions (`src/domain/mission-graph.ts`).
- Five lifecycle modes filtering execution visibility: **Active**, **Limited**, **Queued**, **Frozen**, and **Completed**.
- Priority (`1–3`), start date, deadline, dependency links (`blockedBy` / `unlocks`), optional financial **Budget** goal binding, custom **Measure** progress, and **Soft Lock** confirmation when completing prerequisite-blocked items early.

### Strategy (Goals & Balance Wheel)
- **Goals**: Grouped by life **Area** with interactive timeline bars, deadline tracking, pace calculation (**On track**, **Ahead**, **Behind**), four progress sources (**Manual**, **Folder**, **Project**, **Finance**), and unit measures (`none`, currency, `pcs`/custom unit, `%`, `yes/no`).
- **Balance Wheel**: Interactive SVG Wheel of Life rating spheres from `1` to `10`, live average score, **"What 10 means to me"** reflections, historical snapshots, and automatic **Focus on** / **Maintain** chips.

### Wishes & Budgets
- Nested wish folders with three item types (**Purchase**, **Obligation**, **Leisure**).
- Tracks **Price**, **Saved**, and **Remaining** amounts with seasonal/urgency filters and optional mission links (**Blocked by project** / **Unlocks project**).

### Settings & Data Controls
- **Appearance**: Language (**Українська** / **English**) and Theme (**OLED Dark**, **Monochrome Light**, **System**).
- **Locale & Finance**: First day of week (**Monday**, **Sunday**, **Saturday**), time format (`24h` / `12h AM/PM`), and active currency (`₴ UAH`, `$ USD`, `€ EUR`, `£ GBP`, `zł PLN`).
- **Data Sovereignty**: Full JSON **Export** and **Import**, last-backup timestamp, persistent browser storage status, manual PWA **Update app** trigger, Google **Cloud Firestore** sync controls (`Sync now`, pending queue, conflict resolution, cloud purge), and **Clear Local Database**.

---

## Privacy, Sync, and AI

- **Local-First IndexedDB Storage**: All 16 domain tables live locally in browser **IndexedDB** (`planui:db`). UI state, active theme (`theme`), and your optional Gemini API key remain strictly in browser `localStorage` and never sync to Firestore.
- **Owner-Locked Firestore Sync**: When you sign in with Google, incremental local mutations, deletion tombstones, and assistant history sync to `users/{uid}/{table}/{id}`. Access is enforced in depth at both the client UX layer (`src/config/access.ts`) and database level (`firestore.rules`).
- **Opt-In BYOK Gemini Assistant**: Disabled by default. When activated with your own API key, a compact planner digest, profile notes, saved memories, and recent dialog messages go directly from your browser to the Gemini API. Structured planner mutations (`Proposed changes`) never run silently—they preview clearly and execute only after explicit **Apply** confirmation with atomic Undo.

---

## Tech Stack

| Layer | Technology | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **UI & Language** | React & TypeScript | `19.3.1` / `7.0.2` | Component architecture, strict domain typing |
| **Styling & Design System** | Tailwind CSS + Custom Tokens | `4.3.5` | OLED Dark / Light Monochrome Bento primitives (`src/ds/`) |
| **Typography** | `@fontsource-variable/onest` | `5.3.1` | Bundled offline-ready Latin + Cyrillic variable font |
| **Local Database** | Dexie & `dexie-react-hooks` | `4.4.7` / `4.4.0` | Reactive local-first IndexedDB storage (16 tables) |
| **Validation** | Zod | `4.6.7` | Domain schemas, sync payloads, JSON backup migration |
| **Date & Time** | `@js-temporal/polyfill` | `0.5.1` | Timezone & DST-safe scheduling and overnight shifts |
| **Build & PWA** | Vite & `vite-plugin-pwa` | `8.4.1` / `2.0.0` | Workbox offline precaching scoped for `/planui/` |
| **Cloud Sync (Optional)** | Firebase Auth & Firestore | `13.4.0` | Owner-only cross-device synchronization |
| **AI Assistant (Optional)** | `@google/genai` | `3.7.0` | Client-side BYOK Gemini planning & mutation previews |

---

## Quick Start

### Prerequisites
- **Node.js `24.12+`** (CI & production builds verified on **Node.js `26 LTS`**)

### Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000/`.

To launch the local dev server pre-populated with realistic sample projects, shifts, dependencies, and wishes without affecting production builds, append `?demo=1`:

```text
http://localhost:3000/?demo=1
```

*(The demo seed module lives in `src/dev/demo-seed.ts` under `import.meta.env.DEV` and is completely stripped from production bundles.)*

### Verify & Preview Production Build

```bash
npm run typecheck
npm test
npm run build
npm run preview
```

### Changing the Owner Account

Single-owner access is enforced in two places:

1. `firestore.rules` — update `request.auth.token.email.lower() == "..."` inside `isOwnerAccount()`.
2. `src/config/access.ts` — update `OWNER_EMAIL`.

### Firebase Client Configuration

Public Firebase client settings reside in `firebase-applet-config.json` (guarded by `firestore.rules`) and can be overridden via `VITE_FIREBASE_*` environment variables. Be sure to whitelist `zlbvskr.github.io` and `localhost` under **Firebase Console → Authentication → Settings → Authorized domains**.

---

## Project Structure

```text
.
├── .github/workflows/deploy.yml   # GitHub Actions CI build & Pages deployment
├── docs/
│   ├── design-refs/               # Bento design reference
│   └── screenshots/               # Verified desktop & mobile screenshots for README
├── public/                        # Static PWA icons and favicon.svg
├── scripts/                       # Verification & test runner (scripts/test.mjs)
├── src/
│   ├── assistant/                 # Docked BYOK Gemini drawer, memory, action previews
│   ├── auth/                      # Google Sign-In state & owner gate
│   ├── backup/                    # JSON backup validation & migration
│   ├── balance/                   # Wheel of Life SVG chart, spheres & focus panels
│   ├── config/                    # Owner access & Firebase runtime configuration
│   ├── data/                      # Dexie database, reactive hooks, commands & local reset
│   ├── dev/                       # Dev-only demo seed (?demo=1) excluded from prod builds
│   ├── domain/                    # Mission dependency graph, Zod schemas, integrity, money
│   ├── drag/                      # Timeline drag scheduling & list reordering
│   ├── ds/                        # Bento shell, Cmd+K palette, tokens, sheets, primitives
│   ├── goals/                     # Goals timeline, area groups & editor
│   ├── i18n/                      # Ukrainian (uk) & English (en) dictionaries + Intl utils
│   ├── month/                     # Month calendar, events & shift templates
│   ├── projects/                  # Folders, missions, stages, tasks & lifecycle filters
│   ├── pwa/                       # Service worker lifecycle, base path, storage health
│   ├── ready/                     # Daily Ready focus queue & quick task capture
│   ├── routines/                  # Daily & weekly routine cards and editor
│   ├── settings/                  # Appearance, locale, currency & sync preferences
│   ├── sync/                      # Firestore sync engine, repairDataset & reconciliation
│   ├── time/                      # Temporal intervals, DST safety & overnight shifts
│   ├── timeline/                  # Continuous daily timeline & time navigation
│   ├── ui/                        # Centered Settings dialog, modals & Undo toast
│   └── wishes/                    # Wish folders, savings progress & project unlock links
├── DESIGN.md                      # OLED Monochrome Bento visual specification
├── PRODUCT.md                     # Product architecture & scope specification
├── firebase-applet-config.json    # Firebase web app & Firestore target configuration
├── firestore.rules                # Owner-only Firestore security rules
├── firestore.rules.test.ts        # Security rules test suite
├── index.html                     # Root HTML shell & zero-flash theme initialization
├── package.json                   # Scripts & dependencies
└── vite.config.ts                 # Vite + Workbox PWA build pipeline (/planui/)
```

---

## Deployment (GitHub Pages)

PlanUI deploys automatically via `.github/workflows/deploy.yml` on every push to `main`:

1. **Build**: Runs `npm ci` and `VITE_BASE=/planui/ npm run build` on Node.js `26` to generate `dist/` including `dist/sw.js` and `manifest.webmanifest`.
2. **Publish**: Uploads `dist/` as a GitHub Pages artifact and deploys live to `https://zlbvskr.github.io/planui/`.
3. **Firebase Rules**: Deploy `firestore.rules` to your Firebase project and verify Authorized Domains include `zlbvskr.github.io`.

---

## License

PlanUI is open-source software distributed under the [MIT License](LICENSE).
