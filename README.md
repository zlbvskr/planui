<div align="center">
  <img src="public/favicon.svg" width="64" height="64" alt="PlanUI logo" />
  <h1>PlanUI</h1>
  <p><strong>Local-first personal planner combining a deterministic Mission Dependency Graph with the calm Archival Folio UI and purposeful GSAP motion.</strong></p>
  <p>Time-blocking · Mission Graph · Project Lifecycle Modes · Goals &amp; Balance Wheel · Offline PWA</p>

  <p>
    <strong>English</strong> · <a href="README.uk.md">Українська</a>
  </p>

  <p>
    <a href="https://zlbvskr.github.io/planui/">
      <img src="https://img.shields.io/badge/Live_Demo-Launch_App-D8E2EC?style=for-the-badge&labelColor=0F1114&color=D8E2EC" alt="Live Demo" />
    </a>
    <img src="https://img.shields.io/badge/Design-Archival_Folio-16191E?style=for-the-badge&labelColor=0F1114" alt="Archival Folio Design" />
    <img src="https://img.shields.io/badge/Architecture-Local--First_PWA-16191E?style=for-the-badge&labelColor=0F1114" alt="Local-First PWA" />
    <img src="https://img.shields.io/badge/React-19.3-16191E?style=for-the-badge&labelColor=0F1114" alt="React 19.3" />
    <img src="https://img.shields.io/badge/TypeScript-7.0-16191E?style=for-the-badge&labelColor=0F1114" alt="TypeScript 7.0" />
    <img src="https://img.shields.io/badge/Motion-GSAP_3.15-16191E?style=for-the-badge&labelColor=0F1114" alt="GSAP 3.15" />
    <img src="https://img.shields.io/badge/Dexie-IndexedDB-16191E?style=for-the-badge&labelColor=0F1114" alt="Dexie IndexedDB" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-16191E?style=for-the-badge&labelColor=0F1114" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="https://zlbvskr.github.io/planui/"><strong>Launch Live App</strong></a> ·
    <a href="#why-planui">Why PlanUI</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#design--motion">Design &amp; Motion</a> ·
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
  <img src="docs/screenshots/desktop-dark-day.png" width="100%" alt="PlanUI 3-column Archival Folio desktop workspace showing navigation rail, day timeline, Ready queue, and routines" />
</picture>

<br />

**PlanUI** unifies daily time-blocking, routines, shift calendars, dependency-driven project execution, strategic goals, a Wheel of Life balance tracker, and savings-backed wishlists into a single installable Progressive Web App. Every screen runs instantaneously off browser IndexedDB with zero telemetry, zero external runtime network requests, and deterministic execution state.

---

## Why PlanUI

- **Mission Dependency Graph — Zero Fake Gamification**: No XP, no streaks, no badges, and no subjective task energy filters. Pure domain graph logic computes `available`, `waiting`, `locked`, and `done` states, `unlockImpact` priority scores, and critical paths on the fly.
- **Soft Lock Execution Discipline**: Blocked steps stay out of your daily **Ready** focus list while project lifecycle modes (**Active**, **Limited**, **Queued**, **Frozen**, **Completed**) regulate active scope. When real life changes order, you can still execute a locked step early with explicit confirmation.
- **Archival Folio Dual-Theme Craft**: Designed around warm **Evening Slate** dark (`#0F1114` canvas, `#16191E` folio, `#ECEEF2` ink, `#D8E2EC` indigo-slate accent) and **Cotton Alabaster** light (`#F2F1EE` canvas, `#FAF9F7` page, `#181A1F` ink, `#1F303D` accent). Life-area colors remain strictly semantic, with verified WCAG 2.1 AA contrast (`4.77:1`–`17.41:1`).
- **Editorial Self-Hosted Typography**: Pairs **Literata Variable** (display headings, calendar months, hero numerals) with **Onest Variable** (`tabular-nums` for dense timelines, schedules, and budgets) — bundled offline across 14 Cyrillic + Latin `.woff2` subsets with zero CDN requests.
- **Purposeful Motion & Keyboard Ergonomics**: Calibrated CSS motion tokens (`--ease-out`, `--ease-drawer`), five disciplined GSAP `useGSAP()` set pieces (`<= 700 ms`, never re-triggered on Dexie live-query emissions), instant `Ctrl/⌘ + K` navigation, full modal focus trapping with `:focus-visible` outlines, and scoped `prefers-reduced-motion: reduce` support (`120 ms` opacity fades + synchronous snaps).
- **Local-First Sovereignty**: All 16 domain tables persist locally in **IndexedDB** (`Dexie`) with atomic multi-step Undo, portable JSON backup export/import, and a one-click **Clear Local Database** control in Settings. Works 100% offline with no account required.
- **Per-User Cloud Sync & Opt-In BYOK Gemini AI**: Optional Google Sign-In lets any user register and sync their own isolated `users/{uid}` namespace guarded by `firestore.rules`, while the docked **Gemini Assistant** uses your own API key stored exclusively in `localStorage` and requires explicit **Apply** confirmation before mutating data.
- **Bilingual & DST-Safe by Design**: Instant switching between **Ukrainian** (`uk`) and **English** (`en`), `@js-temporal/polyfill` timezone/DST arithmetic for overnight shifts, and multi-currency tracking (`₴ UAH`, `$ USD`, `€ EUR`, `£ GBP`, `zł PLN`).

---

## Screenshots

> Screenshots below showcase the **Archival Folio** redesign captured across `1440×900` desktop and `390×844` mobile PWA viewports. All views support instant switching between **Ukrainian (`uk`)** and **English (`en`)** in **Evening Slate (Dark)** and **Cotton Alabaster (Light)**.

### Dual Theme Architecture (`1440×900`)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-day.png" width="100%" alt="PlanUI Day workspace in Evening Slate dark theme with week strip, shift interval, timeline, Ready queue, and routines" /><br />
      <sub><strong>Evening Slate Dark (Default)</strong> — <code>#0F1114</code> canvas, live Day timeline, Ready focus &amp; Routines</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-light-day.png" width="100%" alt="PlanUI Day workspace in Cotton Alabaster light theme with warm paper cards and crisp typography" /><br />
      <sub><strong>Cotton Alabaster Light</strong> — <code>#F2F1EE</code> paper canvas, layered folio elevation &amp; ink contrast</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-balance.png" width="100%" alt="Balance Wheel view in Evening Slate dark theme showing SVG life wheel, sphere scores, and Focus On / Maintain inspector" /><br />
      <sub><strong>Balance Wheel · Dark</strong> — Interactive GSAP-animated Wheel of Life &amp; Focus Inspector</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-light-balance.png" width="100%" alt="Balance Wheel view in Cotton Alabaster light theme showing Wheel of Life and sphere ratings" /><br />
      <sub><strong>Balance Wheel · Light</strong> — Crisp semantic sphere tones against Cotton Alabaster surfaces</sub>
    </td>
  </tr>
</table>

### Core Workspace Modules (`1440×900`)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-projects.png" width="100%" alt="Projects workspace with lifecycle filter pills, folder cards, progress bars, and right inspector KPIs" /><br />
      <sub><strong>Projects &amp; Mission Graph</strong> — Lifecycle modes, dependency blockers &amp; baseline-aligned KPIs</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-month.png" width="100%" alt="Month calendar with shift overlays including overnight 20:00–08:00 shift and upcoming events rail" /><br />
      <sub><strong>Month &amp; Overnight Shifts</strong> — Color-coded shifts across midnight &amp; upcoming events inspector</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-goals.png" width="100%" alt="Strategy Goals timeline with area groupings, progress bars, and no-wrap deadline inspector" /><br />
      <sub><strong>Strategy · Goals Timeline</strong> — Area-grouped roadmap bars, pace math &amp; deadline rail</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-wishes.png" width="100%" alt="Wishes screen with folder budgets, urgency badges, and seasonal filter pills" /><br />
      <sub><strong>Wishes &amp; Budgets</strong> — Nested wish folders, multi-currency totals &amp; seasonal filters</sub>
    </td>
  </tr>
</table>

### Modals, Search & AI Assistant (`1440×900`)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-new-task.png" width="100%" alt="New Task modal sheet with autofocused input, subtask builder, date and time pickers" /><br />
      <sub><strong>Quick Task Modal</strong> — Autofocused capture, inline subtasks &amp; schedule pickers</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-settings.png" width="100%" alt="Settings dialog prioritizing Appearance language and theme controls above date/time, sync, AI, and Data controls" /><br />
      <sub><strong>Appearance-First Settings</strong> — Language, theme, locale, currency, Cloud Sync &amp; JSON backup</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-cmdk.png" width="100%" alt="Instant Command Palette opened via Ctrl+K over the Day timeline" /><br />
      <sub><strong>Command Palette (<code>Ctrl/⌘ + K</code>)</strong> — Zero-latency navigation, quick actions &amp; keyboard search</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/desktop-dark-assistant.png" width="100%" alt="Docked 400px right AI Assistant drawer next to scheduled Day tasks" /><br />
      <sub><strong>Docked AI Assistant</strong> — Context-aware BYOK Gemini drawer with explicit approval</sub>
    </td>
  </tr>
</table>

### Mobile PWA (`390×844`)

<p align="center">
  <img src="docs/screenshots/mobile-dark-day.png" width="200" alt="Mobile PWA Day view in Evening Slate dark theme" />
  <img src="docs/screenshots/mobile-dark-month.png" width="200" alt="Mobile PWA Month view with shift calendar" />
  <img src="docs/screenshots/mobile-dark-balance.png" width="200" alt="Mobile PWA Balance wheel view" />
  <img src="docs/screenshots/mobile-light-day.png" width="200" alt="Mobile PWA Day view in Cotton Alabaster light theme" />
</p>

---

## Design & Motion

| Token / System | Evening Slate (Dark) | Cotton Alabaster (Light) | Role |
| :--- | :--- | :--- | :--- |
| **Canvas** (`--bg-canvas`) | `#0F1114` | `#F2F1EE` | App workspace canvas &amp; `theme-color` |
| **Folio Surface** (`--bg-surface`) | `#16191E` | `#FAF9F7` | Sidebar, center pane, inspector rail |
| **Elevated Sheet** (`--bg-surface-elevated`) | `#1E2229` | `#FFFFFF` | Cards, active timeline slots, pickers |
| **Recessed Track** (`--bg-surface-recessed`) | `#0B0D10` | `#EAE8E3` | Recessed grooves &amp; subtle tracks |
| **Primary Ink** (`--text-primary`) | `#ECEEF2` | `#181A1F` | Headings &amp; primary task titles |
| **Accent Solid** (`--accent-solid-bg` / `fg`) | `#D8E2EC` / `#11161C` | `#1F303D` / `#FAF9F7` | Primary CTA buttons, today badges |

### Coordinated Motion Architecture
- **CSS Micro-Interactions & Sheets**: Asymmetric tactile press (`90 ms` down / `150 ms` release, `scale(0.97)`), `300 ms / 250 ms` drawer physics (`cubic-bezier(0.32, 0.72, 0, 1)`), interruptible `@starting-style` Undo toasts (`280 ms`), and instant `0 ms` Command Palette response.
- **Five GSAP `useGSAP()` Set Pieces (`<= 700 ms`)**:
  1. **Task Checkmark (`DsCheckCircle`)**: Ring scale pulse + SVG ink draw (`260 ms`) strictly on `checked` transitions.
  2. **Progress Fill (`DsProgress`)**: Smooth `scaleX` bar growth (`480 ms` mount / `420 ms` update).
  3. **Number Count-Up (`DsAnimatedNumber`)**: Direct DOM text interpolation (`480 ms` / `420 ms`) preserving `%`, currency, and decimal separators.
  4. **Balance Wheel (`BalanceWheel`)**: Direct SVG `<path d>` wedge draw-in (`<= 600 ms` once per session, `320 ms` rating updates) without 60fps React state loops.
  5. **Timeline Drag & Live Time**: Ghost lift (`150 ms`) + drop settle (`220 ms`) in `DragController`, plus current-time line draw &amp; minute halo pulse (`450 ms` / `580–650 ms`).
- **Accessibility**: Modal focus trapping (`isTopmostDialog` + `trapDialogTab`), visible `2px` `:focus-visible` outlines, `@media (hover: hover) and (pointer: fine)` gating, and full `prefers-reduced-motion: reduce` support (`isReducedMotion()` snaps + `120 ms` linear opacity fades).

---

## Modules

### Day & Ready
- Continuous **Day Timeline** with scheduled tasks, calendar events, shift interval overlays, animated current-time indicator, and **Jump to date**.
- **Routines** accordion supporting **Daily** and **Flexible weekly** cadences with visual completion progress.
- **Ready** focus queue surfacing unblocked (`available`), active-mode tasks with `unlockImpact` priority badges, background/optional task toggle, and GSAP-settled drag-and-drop scheduling onto the timeline.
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
- **Appearance**: Language (**Українська** / **English**) and Theme (**Dark**, **Light**, **System**).
- **Date & Time & Currency**: First day of week (**Monday**, **Sunday**, **Saturday**), time format (`24h` / `12h AM/PM`), and active currency (`₴ UAH`, `$ USD`, `€ EUR`, `£ GBP`, `zł PLN`).
- **Data Sovereignty**: Full JSON **Export** and **Import**, last-backup timestamp, persistent browser storage status, manual PWA **Update app** trigger, Google **Cloud Firestore** sync controls (`Sync now`, pending queue, conflict resolution, cloud purge), and **Clear Local Database**.

---

## Privacy, Sync, and AI

- In **Settings → Data**, export a planner backup as JSON. PlanUI checks each export against the import rules before saving it. The size limit is 64 MiB.
- Opt in to include assistant chats and memory. This adds private messages and attachment metadata. The Gemini key and attachment files stay out of the backup. Restoring a planner-only file preserves existing chats.
- At first sign-in, compare the device and cloud records before replacing either copy. The previous version is available from **Settings → Data** in the same profile on this device. If the server rejects a replacement, retry or merge the data.
- If records change after the assistant prepares a proposal, review the updated plan and confirm it again.

- **Local-First IndexedDB Storage**: All 16 domain tables live locally in browser **IndexedDB** (`planui:db`). UI state, active theme (`theme`), and your optional Gemini API key remain strictly in browser `localStorage` and never sync to Firestore.
- **Per-User Isolated Firestore Sync**: When you sign in with Google, incremental local mutations, deletion tombstones, and assistant history sync to your own `users/{uid}/{table}/{id}` namespace. Strict per-user isolation (`request.auth.uid == userId`) is enforced at the database level in `firestore.rules`, with no email allowlist restrictions.
- **Opt-In BYOK Gemini Assistant**: Disabled by default. When activated with your own API key, a compact planner digest, profile notes, saved memories, and recent dialog messages go directly from your browser to the Gemini API. Structured planner mutations (`Proposed changes`) never run silently—they preview clearly and execute only after explicit **Apply** confirmation with atomic Undo.

---

## Tech Stack

| Layer | Technology | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **UI & Language** | React &amp; TypeScript | `19.3.1` / `7.0.2` | Component architecture, strict domain typing |
| **Design System** | Tailwind CSS + Archival Folio DS | `4.3.5` | Dual-theme tokens, focus traps, sheets, primitives (`src/ds/`) |
| **Typography** | `@fontsource-variable/literata` &amp; `onest` | `5.3.1` / `5.3.1` | Bundled offline editorial serif + geometric sans (`tabular-nums`) |
| **Motion** | GSAP &amp; `@gsap/react` | `3.15.1` / `2.1.2` | Lifecycle-safe SVG, progress, count-up &amp; drag choreography |
| **Local Database** | Dexie &amp; `dexie-react-hooks` | `4.4.7` / `4.4.0` | Reactive local-first IndexedDB storage (16 tables) |
| **Validation** | Zod | `4.6.7` | Domain schemas, sync payloads, JSON backup migration |
| **Date &amp; Time** | `@js-temporal/polyfill` | `0.5.1` | Timezone &amp; DST-safe scheduling and overnight shifts |
| **Build &amp; PWA** | Vite &amp; `vite-plugin-pwa` | `8.4.1` / `2.0.0` | Workbox offline precaching scoped for `/planui/` |
| **Cloud Sync (Optional)** | Firebase Auth &amp; Firestore | `13.4.0` | Per-user isolated cross-device synchronization |
| **AI Assistant (Optional)** | `@google/genai` | `3.7.0` | Client-side BYOK Gemini planning &amp; mutation previews |

---

## Quick Start

### Prerequisites
- **Node.js `24.12+`** (CI &amp; production builds verified on **Node.js `26 LTS`**)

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
npm test
VITE_BASE=/planui/ npm run build
VITE_BASE=/planui/ npm run preview
```

In Windows PowerShell, set the base path before building and previewing.

```powershell
$env:VITE_BASE="/planui/"
npm test
npm run build
npm run preview
```

Then open `http://localhost:4173/planui/`.

### Firebase Client Configuration

Public Firebase client settings reside in `firebase-applet-config.json` (guarded by per-user `firestore.rules`) and can be overridden via `VITE_FIREBASE_*` environment variables. Be sure to whitelist your deployment domain and `localhost` under **Firebase Console → Authentication → Settings → Authorized domains**.

---

## Project Structure

```text
.
├── .github/workflows/deploy.yml   # GitHub Actions CI build & Pages deployment
├── docs/
│   └── screenshots/               # Desktop & mobile screenshots displayed in README
├── public/                        # Static PWA icons and favicon.svg
├── src/
│   ├── assistant/                 # Docked BYOK Gemini drawer, memory, action previews
│   ├── auth/                      # Google Sign-In state & auth gate
│   ├── backup/                    # JSON backup validation & migration
│   ├── balance/                   # Wheel of Life SVG chart, GSAP draw-in, spheres & focus panels
│   ├── config/                    # Client auth evaluation & runtime configuration
│   ├── data/                      # Dexie database, reactive hooks, commands & local reset
│   ├── dev/                       # Dev-only demo seed (?demo=1) excluded from prod builds
│   ├── domain/                    # Mission dependency graph, Zod schemas, integrity, money
│   ├── drag/                      # Timeline drag scheduling & GSAP lift/settle transitions
│   ├── ds/                        # Archival Folio shell, focus traps, Cmd+K palette, GSAP wrapper, tokens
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
│   ├── timeline/                  # Continuous daily timeline, current-time indicator & jump to date
│   ├── ui/                        # Centered Settings dialog, modals & Undo toast
│   └── wishes/                    # Wish folders, savings progress & project unlock links
├── firebase-applet-config.json    # Firebase web app & Firestore target configuration
├── firestore.rules                # Per-user isolated Firestore security rules
├── index.html                     # Root HTML shell & zero-flash theme initialization
├── package.json                   # Scripts & dependencies
└── vite.config.ts                 # Vite + Workbox PWA build pipeline (/planui/)
```

---

## Deployment (GitHub Pages)

PlanUI deploys automatically via `.github/workflows/deploy.yml` on every push to `main`:

1. **Test and build** on Node.js `26` with `npm ci`, `npm test`, then `VITE_BASE=/planui/ npm run build`. Failed tests or type checks stop deployment.
2. **Publish**: Uploads `dist/` as a GitHub Pages artifact and deploys live to `https://zlbvskr.github.io/planui/`.
3. **Firebase Rules**: Deploy `firestore.rules` to your Firebase project and verify Authorized Domains include `zlbvskr.github.io`.

---

## License

PlanUI is open-source software distributed under the [MIT License](LICENSE).
