# PlanUI

An offline-first personal planner for your day, projects, goals, life balance, and wishes.

**English** · [Українська](README.uk.md)

<p align="center">
  <img src="docs/screenshots/en/day.png" width="240" alt="Day screen with routines card, daily timeline, week strip, and Ready drawer" />
  <img src="docs/screenshots/en/balance.png" width="240" alt="Balance screen with Wheel of Life chart, focus chips, and rated life areas" />
  <img src="docs/screenshots/en/wishes.png" width="240" alt="Wishes screen with wish folders, totals, and Active filter" />
</p>

PlanUI is a browser-based personal planner built for mobile viewports and desktop browsers. It combines daily time-blocking, routines, monthly shifts and events, project hierarchies, long-term goals, a balance wheel, and a wishlist in one local workspace. It can be installed as a PWA and used offline after the first online load.

## Features

### Day

- Continuous **Day timeline** with scheduled tasks, events, current-time indicator, and **Jump to date**.
- **Routines** panel supporting **Daily** and **Flexible weekly** routines with completion progress.
- **Ready** drawer for unscheduled tasks with an **Energy** filter (**All**, **Low**, **Medium**, **High**) and drag-and-drop scheduling onto the timeline.
- Swipeable week strip and **Month** view with timed, all-day, and recurring **Events**, plus reusable **Shifts** templates (including **Overnight** shifts).

### Projects

- Nested **Folder**, **Project**, **Stage**, and **Task** hierarchy with **Active**, **Completed**, **Archive**, and **All** filters.
- Project properties: **Status** (**Active**, **Scheduled**, **Queued**, **Someday**, **Completed**), **Priority** (1–3), **Start date**, **Deadline**, **Blocker**, and optional **Budget** link to a financial goal.
- Progress tracked by completed tasks or a custom **Measure**; tasks support duration, **Energy**, and direct placement in **Ready**.

### Goals

- Goals organized by life **Area** with a **Goals timeline**, **Deadline**, and pace indicators (**On track**, **Ahead**, **Behind**).
- Four progress sources: **Manual**, **Folder**, **Project**, and **Finance** (saved, target, remaining amounts, and monthly pace).
- Manual **Measure** options: **No measure**, currency, **pcs** (or custom unit), `%`, and **yes/no**.

### Balance

- Interactive **Balance wheel** for rating life areas from 1 to 10, viewing the average score, describing **What 10 means to me**, and reviewing rating **History**.
- **Focus on** and **Maintain** highlight rows based on current ratings.
- Custom life areas with accent colors, drag-to-reorder, and **Archive**.

### Wishes

- Nested folders and three item types: **Purchase**, **Obligation**, and **Leisure**.
- **Price**, **Saved**, and **Remaining** tracking with progress bar, plus **Urgency** (**Timely**, **Seasonal**, **Flexible**, **Long term**).
- Optional project links (**Blocked by project**, **Unlocks project**) and **Active** / **Received** / **All** filtering.

### Settings

- **Appearance**: language (**Ukrainian** / **English**) and **Theme** (**System**, **Light**, **Dark**).
- **Date & time**: **First day of week** (**Monday**, **Sunday**, **Saturday**), **Time format** (**24h**, **12h (AM/PM)**), and **Currency** (`₴ UAH`, `$ USD`, `€ EUR`, `£ GBP`, `zł PLN`).
- **Settings → Data & Account and Sync**: JSON **Export** and **Import**, last-backup status, browser persistent storage indicator, manual **Update app** prompt when a new PWA build is available, and optional Google Sign-In for **Cloud Firestore** sync (`Sync now`, pending/conflict status, conflict discard, and cloud data deletion).

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/en/add-task.png" width="240" alt="New task bottom sheet with title input, time picker, duration, and energy options" /><br /><sub>New task</sub></td>
    <td align="center"><img src="docs/screenshots/en/month.png" width="240" alt="Monthly calendar view with work shifts and upcoming events drawer" /><br /><sub>Month and shifts</sub></td>
    <td align="center"><img src="docs/screenshots/en/projects.png" width="240" alt="Projects screen with folders, project progress, and status indicators" /><br /><sub>Projects</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/en/goals.png" width="240" alt="Goals screen with timeline and progress cards grouped by life area" /><br /><sub>Goals</sub></td>
    <td align="center"><img src="docs/screenshots/en/wishes-group.png" width="240" alt="Wish folder view showing item price, urgency pill, and savings progress bar" /><br /><sub>Wish folder</sub></td>
    <td align="center"><img src="docs/screenshots/en/settings.png" width="240" alt="Settings bottom sheet with appearance, date and time, currency, and data controls" /><br /><sub>Settings</sub></td>
  </tr>
</table>

### Light theme

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/en/light-day.png" width="240" alt="Day screen in light theme with routines card and daily timeline" /><br /><sub>Day (light theme)</sub></td>
    <td align="center"><img src="docs/screenshots/en/light-balance.png" width="240" alt="Balance screen in light theme with Wheel of Life and rated life areas" /><br /><sub>Balance (light theme)</sub></td>
  </tr>
</table>

See [docs/screenshots/README.md](docs/screenshots/README.md) for screenshot capture instructions.

## Tech stack

- **React** and **TypeScript** — UI and application logic
- **Tailwind CSS** (`@tailwindcss/vite`) — styling and theme tokens
- **Dexie** and **dexie-react-hooks** — primary local-first IndexedDB storage and reactive queries
- **Firebase Auth & Cloud Firestore** — owner-only multi-device sync via Google Sign-In
- **@google/genai** — optional client-side BYOK Gemini planning assistant with user-approved plans and memory
- **@js-temporal/polyfill** — timezone-aware date and time calculations
- **Zod** — domain, sync, and backup schema validation
- **Vite** and **vite-plugin-pwa** (Workbox) — static PWA bundle scoped for `/planui/` on GitHub Pages

## Getting started

Requirements: **Node.js 24.12+** (tested on **Node.js 26 LTS**).

```bash
npm install
npm run dev
```

Open `http://localhost:3000/`.

To typecheck, run tests, build the static GitHub Pages bundle, and preview locally:

```bash
npm run typecheck
npm test
npm run build
npm run preview
```

### Changing the owner email

PlanUI enforces single-owner access in depth:

1. `firestore.rules` — update `request.auth.token.email.lower() == "..."` inside `isOwnerAccount()`.
2. `src/config/access.ts` — update `OWNER_EMAIL`.

### Firebase client config

Public Firebase web app config lives in `firebase-applet-config.json` (protected by `firestore.rules`), and can optionally be overridden with `VITE_FIREBASE_*` environment variables. Add `zlbvskr.github.io` (and `localhost`) under **Firebase Console → Authentication → Settings → Authorized domains**.

## Data, sync, and assistant privacy

- **Local-first by default**: all planner records are stored locally in browser **IndexedDB** (`planui:db`), while UI state, `theme`, and your optional BYOK Gemini API key live strictly in **localStorage** (never synced to Firestore). PlanUI works completely offline without an account.
- **Owner-only Firestore sync**: when signed in with the owner Google account, dirty domain records, deletion tombstones, and assistant threads/messages/memory sync to `users/{uid}/{table}/{id}` under `firestore.rules` (using memory cache only in Firestore SDK since Dexie is the offline store).
- **BYOK Gemini assistant**: disabled by default. When enabled and you send a message, a compact planner profile, your "About me", saved memory notes, and the recent thread messages are sent directly from your browser to the Gemini API using your own API key. Proposed planner edits and memory updates are never applied silently — you review and approve them with **Apply** (with full atomic rollback and undo).

## Project structure

```text
.
├── docs/screenshots/             # README screenshots and capture guide
├── public/                       # Static PWA icons and favicon
├── src/
│   ├── backup/                   # JSON backup validation, migration, and reminders
│   ├── balance/                  # Balance wheel, life areas, and focus blocks
│   ├── data/                     # Dexie IndexedDB schema, sync tracking hooks, commands, coordination
│   ├── domain/                   # Types, Zod schemas, integrity rules, progress, money
│   ├── drag/                     # Timeline drag scheduling and drag-to-reorder
│   ├── ds/                       # Design system tokens, icons, sheets, rows, pickers
│   ├── goals/                    # Goals timeline, cards, and editor
│   ├── i18n/                     # Ukrainian and English dictionaries and Intl formatters
│   ├── month/                    # Monthly calendar, events, and shift templates
│   ├── projects/                 # Folders, projects, stages, tasks, status controls
│   ├── pwa/                      # Service worker updates, base path, storage health
│   ├── ready/                    # Ready drawer, energy filter, and task scheduling
│   ├── routines/                 # Daily and flexible weekly routines panel and editor
│   ├── settings/                 # Theme, week start, time format, and currency preferences
│   ├── sync/                     # Firestore sync engine, repairDataset, first-sign-in reconciliation
│   ├── time/                     # Temporal intervals, DST handling, events, and shifts
│   ├── timeline/                 # Continuous daily timeline and date jump controls
│   ├── ui/                       # Settings/data/sync panel, navigation state, undo toast
│   └── wishes/                   # Wish folders, wish rows, savings progress, editors
├── firebase-applet-config.json   # Firebase web app and Firestore database config
├── firestore.rules               # Owner-only Firestore security rules
├── index.html                    # Entry document and initial theme bootstrap
├── package.json                  # Scripts and dependencies
├── server.ts                     # Express full-stack server (/healthz, Vite dev, dist SPA fallback)
└── vite.config.ts                # Vite and root-scoped Workbox PWA configuration
```

## Deployment (GitHub Pages)

PlanUI is a static PWA deployed via `.github/workflows/deploy.yml` on push to `main`:

1. **Build**: `npm run build` typechecks and outputs the `/planui/`-scoped PWA bundle to `dist/`.
2. **Deploy**: GitHub Actions uploads `dist/` and publishes it to `https://zlbvskr.github.io/planui/`.
3. **Firebase setup**: deploy `firestore.rules` to your Firebase project and add `zlbvskr.github.io` to **Firebase Authentication → Authorized domains**.

## License

PlanUI is distributed under the [MIT License](LICENSE).
