<div align="center">
  <img src="public/favicon.svg" width="64" height="64" alt="PlanUI logo" />
  <h1>PlanUI</h1>
  <p><strong>An offline-first personal planner for daily work, projects and long-term goals.</strong></p>

  <p>
    <strong>English</strong> · <a href="README.uk.md">Українська</a>
  </p>

  <p>
    <a href="https://zlbvskr.github.io/planui/">
      <img src="https://img.shields.io/badge/Live_Demo-Launch_App-D8E2EC?style=for-the-badge&labelColor=0F1114&color=D8E2EC" alt="Open PlanUI" />
    </a>
    <img src="https://img.shields.io/badge/React-19.3-16191E?style=for-the-badge&labelColor=0F1114" alt="React 19.3" />
    <img src="https://img.shields.io/badge/TypeScript-7.0-16191E?style=for-the-badge&labelColor=0F1114" alt="TypeScript 7.0" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-16191E?style=for-the-badge&labelColor=0F1114" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#get-started">Get started</a> ·
    <a href="#modules">Modules</a> ·
    <a href="#privacy-sync-and-ai">Privacy, sync and AI</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#tech-stack">Tech stack</a> ·
    <a href="#quick-start">Local setup</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark-day.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/desktop-light-day.png" />
  <img src="docs/screenshots/desktop-dark-day.png" width="100%" alt="PlanUI 3-column Archival Folio desktop workspace showing navigation rail, day timeline, Ready queue, and routines" />
</picture>

**PlanUI** is an installable personal planner for your day, work shifts, projects, goals and savings. It stores your plans in the browser and works offline after the first online load. Google sign-in enables sync across devices. The Gemini assistant is optional.

## Get started

1. [Open PlanUI](https://zlbvskr.github.io/planui/) and choose **Work locally** to keep your plans in this browser only, or sign in with Google. You can install the app from a supported browser.
2. In **Day**, create a task. Leave it unscheduled to keep it in **Ready**, or choose a date, start time and duration. The calendar opens on the day you were viewing.
3. If the task overlaps a shift, event or another task, review the names, time ranges and overlap durations. Select a suggested free time or choose **Schedule anyway**.

In **Settings**, choose English or Ukrainian, a light, dark or system theme, the start of the week, time format and currency. Use **Update app** when a new version is available.

Press **Ctrl+K** or **⌘K** to open **Quick search**. You can find a task, switch sections or run a command. The Ukrainian queries `код-рев’ю`, `код-рев'ю` and `код ревю` all match the same title.

## Modules

### Day and routines

- The timeline shows tasks, events and shifts, including overnight shifts. Drag an available task from **Ready** onto the timeline to schedule it.
- Select a scheduled task in the desktop action queue to open its editor and highlight its time slot. On mobile, open the task and tap **Show in schedule**. **Now** returns to the current time.
- Filter **Ready** by context or step size. The count beside a task shows how many other steps it can unlock. Use **Show background projects** to include tasks from limited projects.
- Add subtasks, set a waiting condition or track a daily routine or a weekly target. When you navigate away from an edited task, you can save or discard your changes.

### Month and recurring events

- Use shift templates for regular schedules. A shift that ends after midnight spans both calendar days.
- Repeat an event every week or every few weeks. When you edit or delete a repeat, choose a single date (for example, **Only 06.01.2027**), **This and following** or **Entire series**. Editing a single occurrence creates a separate event for that date.
- An **All day** event blocks time by default. Turn off **Blocks time** to keep a reminder on the calendar and leave the day available for scheduling.

### Projects and dependencies

- Organize work into folders, projects, stages and tasks. Set deadlines and dependencies, or wait for a date or an external condition. The dependency graph determines which steps are available.
- **Active** shows active projects only. Use **Queued** for work you plan to start later. Other filters include **Limited**, **Frozen**, **Completed** and **All**. Completed projects and archived projects share the **Completed** view.

### Strategy and wishes

- Track goals manually or link their progress to a folder, project or finances. A numeric goal with a future deadline shows the remaining amount and the pace needed to finish. For example, 7 books over 110 days works out to about one book every 16 days.
- Rate life areas from 1 to 10 in **Balance**. Select a sector to see its name and score next to the wheel. Review past assessments and the areas listed under **Focus on** and **Maintain**.
- Group purchases, obligations and leisure plans in **Wishes**. Track the price, savings and remaining amount, filter by season or urgency and link wishes to project dependencies.

## Privacy, Sync, and AI

### Local storage and sync

PlanUI stores planner data in IndexedDB using Dexie. Local mode and signed-in accounts use separate profiles. When you sign in with Google, you can copy your local plans, chats and assistant memory into the account. Your Gemini key stays in its original profile.

Firestore sync includes planner records, deletions, assistant chats and memory. When both the device and cloud contain data at first sign-in, compare the records and choose whether to merge them or replace one copy. **Settings → Account & Sync** includes **Sync now** and conflict review.

### Backups and recovery

- In **Settings → Data**, choose **Export** to save a JSON backup. PlanUI validates the file before saving it. The limit is 64 MiB. Choose **Import** to preview a backup before restoring it.
- Select **Include assistant chats and memory** to add private messages, memory notes and attachment metadata. The Gemini key and attachment files are excluded. Importing a planner-only backup preserves existing chats.
- Before replacing data during sync, PlanUI saves a recovery copy in the current profile on this device. Open **Settings → Data → Review backup from before replacement** to inspect and restore it.

### Gemini assistant

1. Open **Settings → AI Assistant**, enable the assistant and enter your own Gemini API key. The key is stored in this browser’s `localStorage` for the current profile.
2. Use **What the assistant knows** to inspect the planner summary and memory. Sending a message requires a connection. The browser sends the request, relevant context, recent conversation and any selected attachments directly to Gemini.
3. Review the proposed actions and select the ones to run. Choose **Allow change** or **Allow deletion** for a single action. For multiple actions, the button shows the selected count. If validation fails, **Fix with AI** requests a revised plan for review. If a record changed after the preview, review the updated plan and confirm again.

## Screenshots

The examples use sample data in the Ukrainian interface.

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/desktop-task-focus.jpg" width="100%" alt="Day timeline with a highlighted task and its editor" /></td>
    <td width="50%" align="center"><img src="docs/screenshots/desktop-dark-month.png" width="100%" alt="Month calendar with shifts and upcoming events" /></td>
  </tr>
  <tr>
    <td align="center">Day timeline with a highlighted task and its editor</td>
    <td align="center">Month calendar with shifts and upcoming events</td>
  </tr>
</table>

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-scheduling.jpg" width="100%" alt="Overlaps with a shift and a meeting, plus two free times" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-recurrence.jpg" width="100%" alt="Edit one date, future occurrences or the entire series" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-reminder.jpg" width="100%" alt="All-day reminder with time blocking turned off" /></td>
  </tr>
  <tr>
    <td align="center">Overlaps with a shift and a meeting, plus two free times</td>
    <td align="center">Edit one date, future occurrences or the entire series</td>
    <td align="center">All-day reminder with time blocking turned off</td>
  </tr>
</table>

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-projects.jpg" width="100%" alt="Two active projects and a separate queue" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-goals.jpg" width="100%" alt="Remaining work and pace for each goal" /></td>
    <td width="33%" align="center"><img src="docs/screenshots/mobile-balance.jpg" width="100%" alt="Selected area and score below the balance wheel" /></td>
  </tr>
  <tr>
    <td align="center">Two active projects and a separate queue</td>
    <td align="center">Remaining work and pace for each goal</td>
    <td align="center">Selected area and score below the balance wheel</td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/desktop-dark-wishes.png" width="100%" alt="Wish folders and savings" /></td>
    <td width="50%" align="center"><img src="docs/screenshots/desktop-dark-assistant.png" width="100%" alt="Gemini assistant setup next to the day timeline" /></td>
  </tr>
  <tr>
    <td align="center">Wish folders and savings</td>
    <td align="center">Gemini assistant setup next to the day timeline</td>
  </tr>
</table>

## Design & Motion

The Archival Folio interface pairs Literata headings with Onest text and tabular numbers. The **Evening Slate** and **Cotton Alabaster** palettes share the same layout. The app bundles both fonts locally. CSS handles basic transitions and GSAP animates the balance wheel, progress indicators and drag interactions. The interface respects `prefers-reduced-motion` and supports keyboard navigation in dialogs.

## Tech Stack

| Layer | Technology | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **UI & Language** | React &amp; TypeScript | `19.3.1` / `7.0.2` | Component architecture, strict domain typing |
| **Design System** | Tailwind CSS + Archival Folio DS | `4.3.5` | Dual-theme tokens, focus traps, sheets, primitives (`src/ds/`) |
| **Typography** | `@fontsource-variable/literata` &amp; `onest` | `5.3.1` / `5.3.1` | Bundled offline editorial serif + geometric sans (`tabular-nums`) |
| **Motion** | GSAP &amp; `@gsap/react` | `3.15.1` / `2.1.2` | Balance wheel, progress indicators and drag interactions |
| **Local Database** | Dexie &amp; `dexie-react-hooks` | `4.4.7` / `4.4.0` | Reactive local-first IndexedDB storage (16 planner tables) |
| **Validation** | Zod | `4.6.7` | Domain schemas, sync payloads, JSON backup migration |
| **Date &amp; Time** | `@js-temporal/polyfill` | `0.5.1` | Timezone &amp; DST-safe scheduling and overnight shifts |
| **Build &amp; PWA** | Vite &amp; `vite-plugin-pwa` | `8.4.1` / `2.0.0` | Workbox offline precaching scoped for `/planui/` |
| **Cloud Sync (Optional)** | Firebase Auth &amp; Firestore | `13.4.0` | Per-user isolated cross-device synchronization |
| **AI Assistant (Optional)** | `@google/genai` | `3.7.0` | Client-side BYOK Gemini planning &amp; mutation previews |

## Quick Start

Use Node.js 26 and npm to match [the GitHub Actions workflow](.github/workflows/deploy.yml). Run these commands from the repository root.

```bash
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000/) for the planner or [the demo with sample data](http://localhost:3000/?demo=1) for a separate development database. Add `&theme=light` or `&theme=dark` to choose a theme. The [demo seed](src/dev/demo-seed.ts) runs only in development.

### Test and preview the production build

```bash
npm test
VITE_BASE=/planui/ npm run build
VITE_BASE=/planui/ npm run preview
```

In Windows PowerShell, set the base path before building and previewing.

```powershell
$env:VITE_BASE = "/planui/"
npm test
npm run build
npm run preview
```

Open [localhost:4173/planui/](http://localhost:4173/planui/). For a site served from the root, omit `VITE_BASE`. The build includes the TypeScript check.

### Firebase configuration

For your own deployment, configure the web client in [firebase-applet-config.json](firebase-applet-config.json) or override the values with the `VITE_FIREBASE_*` variables listed in [.env.example](.env.example). Enable Google sign-in, add the deployment domain and `localhost` to the authorized domains and deploy [firestore.rules](firestore.rules) to your Firestore database.

## Project Structure

```text
.
├── .github/workflows/deploy.yml   # GitHub Actions CI build & Pages deployment
├── docs/
│   └── screenshots/               # Desktop & mobile screenshots displayed in README
├── public/                        # Static PWA icons and favicon.svg
├── src/
│   ├── assistant/                 # Gemini, chats, memory and proposed changes
│   ├── auth/                      # Google Sign-In state & auth gate
│   ├── backup/                    # JSON backup validation & migration
│   ├── balance/                   # Wheel of Life SVG chart, GSAP draw-in, spheres & focus panels
│   ├── config/                    # Client auth evaluation & runtime configuration
│   ├── data/                      # IndexedDB, commands, recurring event edits and tab coordination
│   ├── dev/                       # Development demo data (?demo=1)
│   ├── domain/                    # Mission dependency graph, Zod schemas, integrity, money
│   ├── drag/                      # Timeline drag scheduling & GSAP lift/settle transitions
│   ├── ds/                        # Shell, search, date and time pickers and animations
│   ├── goals/                     # Goals timeline, area groups & editor
│   ├── i18n/                      # Ukrainian (uk) & English (en) dictionaries + Intl utils
│   ├── month/                     # Month calendar, events & shift templates
│   ├── projects/                  # Folders, missions, stages, tasks & lifecycle filters
│   ├── pwa/                       # Service worker lifecycle, base path, storage health
│   ├── ready/                     # Ready queue, task capture and conflict review
│   ├── routines/                  # Daily & weekly routine cards and editor
│   ├── settings/                  # Appearance, locale, currency & sync preferences
│   ├── sync/                      # Firestore sync engine, repairDataset & reconciliation
│   ├── time/                      # Intervals, free slots, recurrence and goal pace
│   ├── timeline/                  # Continuous daily timeline, current-time indicator & jump to date
│   ├── ui/                        # Settings, dialogs and undo notifications
│   └── wishes/                    # Wish folders, savings progress & project unlock links
├── .env.example                   # Example build and Firebase settings
├── firebase-applet-config.json    # Firebase web app & Firestore target configuration
├── firestore.rules                # Per-user isolated Firestore security rules
├── index.html                     # Root HTML shell & zero-flash theme initialization
├── package.json                   # Scripts & dependencies
└── vite.config.ts                 # Vite + Workbox PWA build pipeline (/planui/)
```

## Deployment (GitHub Pages)

The [deployment workflow](.github/workflows/deploy.yml) runs on pushes to `main` and supports manual runs. It installs locked dependencies with `npm ci`, runs the tests, builds with `VITE_BASE=/planui/` and publishes `dist/` to [GitHub Pages](https://zlbvskr.github.io/planui/) after successful checks. Firebase rules are deployed separately.

## License

PlanUI is open-source software distributed under the [MIT License](LICENSE).
