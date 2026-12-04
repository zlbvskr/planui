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
- **Data**: JSON **Export** and **Import**, last-backup status, browser persistent storage indicator, and manual **Update app** prompt when a new PWA build is available.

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
- **Dexie** and **dexie-react-hooks** — IndexedDB storage and reactive queries
- **@js-temporal/polyfill** — timezone-aware date and time calculations
- **Zod** — domain and backup schema validation
- **Vite** and **vite-plugin-pwa** (Workbox) — production bundle and offline caching

## Getting started

Requirements: **Node.js 22** (matches the GitHub Actions workflow) and **Bun** (matches `bun.lock`). The `build` script invokes `npm run typecheck`, so `npm` from Node.js 22 is also used during builds; CI in `.github/workflows/deploy.yml` runs with Node.js 22 and `npm`.

```bash
git clone https://github.com/zlbvskr/planui.git
cd planui
bun install
bun run dev
```

Open `http://localhost:3000/`.

To check types, build the production bundle, and preview it locally:

```bash
bun run typecheck
bun run build
bun run preview
```

Service worker registration is disabled in `dev`. Use `bun run preview` to test offline behavior.

### Environment variables

No API keys or external credentials are required. One optional build variable is defined in `.env.example`:

- `VITE_BASE` — fixed base path for static hosting under a subpath (defaults to `./`).

## Data and privacy

- All planner records are stored locally in the browser in **IndexedDB** (`planui:db`), while interface preferences and navigation state are cached in **localStorage**.
- PlanUI has no user accounts, no application server, and makes no external API requests.
- In **Settings → Data**, you can **Export** all data (tasks, placements, routines, events, shifts, projects, stages, folders, goals, life areas, balance ratings, wishes, wish folders, and settings) to a `planui-backup-YYYY-MM-DD.json` file, or **Import** a JSON backup with schema and integrity checks (up to 20 MB), a record-count preview, and an option to save a copy of current data before replacing it.
- **Settings → Data** also displays browser persistent storage status and estimated usage. As noted inside the app, the browser reduces the risk of eviction, but does not guarantee permanent storage—make JSON backups regularly and keep them outside browser storage.

## Project structure

```text
.
├── .github/workflows/deploy.yml  # GitHub Pages build and deploy workflow
├── docs/screenshots/             # README screenshots and capture guide
├── public/                       # Static icons and .nojekyll
├── src/
│   ├── backup/                   # JSON backup validation, migration, and reminders
│   ├── balance/                  # Balance wheel, life areas, and focus blocks
│   ├── data/                     # Dexie IndexedDB schema, queries, commands, coordination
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
│   ├── time/                     # Temporal intervals, DST handling, events, and shifts
│   ├── timeline/                 # Continuous daily timeline and date jump controls
│   ├── ui/                       # Settings/data panel, navigation state, undo toast
│   └── wishes/                   # Wish folders, wish rows, savings progress, editors
├── index.html                    # Entry document and initial theme bootstrap
├── package.json                  # Scripts and dependencies
└── vite.config.ts                # Vite and Workbox PWA configuration
```

## Deployment

- **GitHub Pages**: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on pushes to `main` and via manual `workflow_dispatch`. It installs dependencies on Node.js 22, runs `npm run build`, prepares `dist/.nojekyll` and `dist/404.html`, and deploys `dist/` with GitHub Pages Actions.
- **Static hosting**: `bun run build` outputs static files to `dist/`. Serve `dist/` over HTTPS to enable PWA installation and service worker caching, and set `VITE_BASE` if deploying under a subpath.

## License

PlanUI is distributed under the [MIT License](LICENSE).
