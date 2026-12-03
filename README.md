[English](README.md) · [Українська](README.uk.md)

# PlanUI

**An open-source personal planner for your day, projects, and long-term goals.**

Block out time on a daily timeline, add work shifts to your calendar, and keep project tasks in the same place. PlanUI runs in your browser without an account or an application server. You can install it as a progressive web app (PWA) and use it offline after the first successful online load.

[Open PlanUI](https://zlbvskr.github.io/planui/) · [Quick start](#quick-start) · [Report an issue](https://github.com/zlbvskr/planui/issues/new/choose)

[![Deploy to GitHub Pages](https://github.com/zlbvskr/planui/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/zlbvskr/planui/actions/workflows/deploy.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Screenshots

<p>
  <img src="docs/screenshots/day.jpg" width="185" alt="Daily timeline with two scheduled tasks and the Ready drawer" />
  <img src="docs/screenshots/month.jpg" width="185" alt="Monthly calendar with highlighted work shifts" />
  <img src="docs/screenshots/projects.jpg" width="185" alt="Project with a progress bar and three tasks, including one completed task" />
  <img src="docs/screenshots/balance.jpg" width="185" alt="Wheel of Life with rated areas and suggestions for what to focus on" />
</p>

The screenshots show the Ukrainian interface with sample data. PlanUI also supports English.

## What you can do

| Section | What it does |
| --- | --- |
| **Day** | Time-block tasks on a continuous timeline. Keep work that has yet to be scheduled in **Ready** and drag it onto the timeline when you have a slot. |
| **Month** | Add timed or all-day events. Create reusable shift templates and apply them to multiple dates, including overnight shifts. |
| **Projects** | Group work into folders, projects, stages, and tasks. Follow progress by task completion or by a custom measure. |
| **Goals** | Set a target and track your progress toward a deadline. Enter progress yourself or link a project folder to use its progress. |
| **Balance** | Rate life areas from 1 to 10, describe what a 10 means to you, and see how your ratings change over time. |
| **Wishes** | Organize a wishlist into folders, track prices and savings, and mark items as received. |

In **Settings**, you can change the language, theme, first day of the week, time format, and currency.

## Quick start

1. [Open PlanUI in your browser](https://zlbvskr.github.io/planui/).
2. In **Day**, select **+** next to **Ready**. Enter a title and create the task to add it to the list. To give it a time slot right away, open **Time** and set the date, start time, and duration before creating it.
3. To schedule an existing task, open **Ready**, select the task, and choose **Schedule**. You can also drag it onto the timeline.
4. For a calendar event, open **Day → Month** and select **+** beside **Events**. For a work rota, choose **Shifts → Template**, enter the hours, select the dates, and choose **Done**.
5. To break a larger plan into steps, create a **Project**, open it, and select **Add task**. Choose **Task** or **Stage** in the form.

[See the task creation screen](docs/screenshots/add-task.jpg).

## Install the PWA

Open the [app](https://zlbvskr.github.io/planui/) while you have an internet connection.

- **iPhone or iPad (Safari)** · Open **Share → Add to Home Screen**.
- **Android (Chrome)** · Open the browser menu and choose **Install app** or **Add to Home screen**.
- **Desktop (Chrome or Edge)** · Use the install icon in the address bar or the browser’s app menu when available.

Once the service worker finishes caching the app, you can reopen it offline using the same browser profile or installed app.

## Local data and backups

PlanUI stores your plans in IndexedDB in the browser. Each browser profile and site origin has its own data. To carry your plans to another device or browser, export a backup and import it there.

1. In **Settings → Data**, select **Export** to save a file named `planui-backup-YYYY-MM-DD.json`. Some devices also support sharing the file through the system share menu.
2. To restore, use **Settings → Data → Import** and choose the JSON file.
3. Review the record counts. If needed, save a copy of the current data before selecting **Replace data**. Import replaces the current records.

Keep the backup somewhere outside browser storage. Clearing site data can remove your plans.

## Development and self-hosting

Use **Node.js 22 LTS (22.12 or later in the 22.x line)** and npm. The GitHub Pages workflow also uses Node.js 22.

~~~bash
git clone https://github.com/zlbvskr/planui.git
cd planui
npm install
npm run dev
~~~

Open `http://localhost:3000/`. To check types, build, and preview the production app:

~~~bash
npm run typecheck
npm run build
npm run preview
~~~

Test offline behavior in the production preview. The development server has service worker registration disabled.

The production build outputs static files to `dist/`. Serve that directory over HTTPS for PWA installation. Paths are relative by default. To set a fixed base path for a custom deployment, supply `VITE_BASE` when building.

To publish a fork on GitHub Pages, choose **GitHub Actions** under **Settings → Pages → Build and deployment**, then run **Deploy to GitHub Pages** from the Actions tab or push to `main`. The [workflow](.github/workflows/deploy.yml) checks types, builds the app, and deploys the result.

PlanUI uses React, TypeScript, and Tailwind CSS for the interface, Dexie for IndexedDB, Temporal for date and time calculations, Zod for data validation, and Vite with Workbox for the PWA build.

## Contributing and license

Bug reports, translations, and pull requests are welcome. See the [contribution guide](CONTRIBUTING.md) for setup and review notes.

PlanUI is distributed under the [MIT License](LICENSE).
