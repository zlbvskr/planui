[English](README.md) | [Українська](README.uk.md)

# PlanUI

**Your day, projects, goals, life balance, and wishlist — in one fast, offline-first PWA that never leaves your device.**

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![Deploy to GitHub Pages](https://github.com/YOUR_GITHUB_USERNAME/planui/actions/workflows/deploy.yml/badge.svg)](https://github.com/YOUR_GITHUB_USERNAME/planui/actions/workflows/deploy.yml)
[![PWA Ready](https://img.shields.io/badge/PWA-Offline--First-black.svg)](https://YOUR_GITHUB_USERNAME.github.io/planui/)

**Live Demo:** https://YOUR_GITHUB_USERNAME.github.io/planui/

---

## What Is PlanUI?

PlanUI is a free, open-source Progressive Web App (PWA) personal planner built for speed and one-handed mobile ergonomics. There are **no accounts, no servers, no analytics, and no tracking** — all your plans, tasks, and notes are stored locally in your browser and never transmitted anywhere.

---

## Features & Why PlanUI

### Core Planning Workspace
- **Day** — Continuous multi-day timeline with drag-and-drop task scheduling, duration resizing, quick jump to date/time, current-time indicator, swipeable week strip, and a 3-detent **Ready** drawer for unscheduled tasks.
- **Month** — Full calendar grid with all-day and timed events, an upcoming events drawer, customizable work shift templates, and fast shift painting (including overnight shifts and DST transition handling).
- **Projects** — Organize work into color-coded folders, projects, stages, and tasks with automatic progress calculation (by tasks or custom numeric/boolean measures), Active / Completed / Archive views, and undo support.
- **Goals** — Track goals over time on a horizontal timeline with pace indicators (ahead, on track, behind), linked to life areas and either manual measures or live folder progress.
- **Balance** — Interactive animated **Wheel of Life** with 1–10 ratings per area, personal "what a 10 means to me" criteria, rating history, and Focus recommendations (*Focus on* / *Maintain*).
- **Wishes** — Organize things and experiences you want into folders, track target prices and saved amounts, and move fulfilled items to Received.

### Why People Choose PlanUI
- **100% Private:** Zero servers, zero logins, zero telemetry, zero cookies.
- **Instant & Offline-First:** Opens immediately and works seamlessly without an internet connection via Service Worker caching.
- **Installable App:** Installs like a native app on iOS, Android, and desktop.
- **Open Source (MIT):** Audit the code, fork it, or host your own copy in minutes.
- **Tailored to Your Habits:**
  - **Languages:** Ukrainian (`Українська`) and English (`English`).
  - **Themes:** System, Light (`#FAF9F6`), and pure OLED Dark (`#000000`).
  - **First Day of Week:** Monday, Sunday, or Saturday.
  - **Time Format:** 24-hour or 12-hour (AM/PM).
  - **Currency:** UAH (`₴`), USD (`$`), EUR (`€`), GBP (`£`), or PLN (`zł`).

---

## How It Works

PlanUI is a 100% client-side static web application hosted on **GitHub Pages** and deployed automatically via **GitHub Actions**.

- **Primary Database:** Structured data (tasks, placements, projects, goals, life areas, balance ratings, shifts, events, wishes, and settings) is stored locally in **IndexedDB** via **Dexie** (`planui:db`).
- **UI & Session State:** Preferences (theme, language, week start, time format, currency), navigation state, backup reminder timestamps, and cross-tab coordination use **`localStorage`** and **`sessionStorage`** with the **`planui:`** key prefix so keys never collide with other apps on `*.github.io`.
- **No Cookies:** Cookies are never used, meaning no personal data is ever attached to HTTP requests.
- **Persistent Storage:** On startup, PlanUI requests `navigator.storage.persist()` when supported by your browser to help protect local data from automatic eviction.

---

## ⚠ Backups

Because PlanUI stores everything exclusively on your device, **clearing browser site data, switching to another device or browser, or using Incognito/Private mode will result in data loss.**

### How to Back Up & Restore
1. Tap the **Gear icon** in the top-right corner to open **Settings**.
2. Under **Data**, tap **Export** (or **Share** on mobile) to save a `planui-backup-YYYY-MM-DD.json` file.
3. To restore on any device, open **Settings → Import**, select your `.json` file, review the record summary, and confirm replacement.

**Best practices:**
- Save a backup weekly to cloud storage (iCloud Drive, Google Drive, Dropbox) or a USB drive.
- PlanUI tracks your last export date (`Last backup: N days ago`) and shows a gentle reminder banner if more than **7 days** have passed without an export.
- Backup files are **language-independent** — you can export in Ukrainian and import in English (or vice versa), and older legacy backups migrate automatically.
- **iOS users:** Always install PlanUI to your **Home Screen**. In a regular Safari tab, iOS WebKit may automatically purge site data after ~7 days without visits.

---

## Install as a PWA

- **iPhone / iPad (Safari):** Open the app → tap the **Share** button → select **Add to Home Screen**.
- **Android (Chrome / Edge):** Tap the browser menu (⋮) → **Install app** or **Add to Home screen**.
- **Desktop (Chrome / Edge):** Click the **Install** icon in the address bar.

---

## Deploy Your Own Copy

1. **Fork** this repository on GitHub (keep the repository name `planui`, or use any name — paths are relative).
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Push to `main` (or trigger **Deploy to GitHub Pages** manually in the **Actions** tab).

---

## Local Development

```bash
npm install
npm run dev
```

Build and preview the production bundle (Service Worker is enabled in production builds):

```bash
npm run build
npm run preview
```

---

## Tech Stack

- **UI:** React 19, TypeScript, Tailwind CSS v4
- **Build & PWA:** Vite, `vite-plugin-pwa` (Workbox)
- **Local Storage:** Dexie (IndexedDB), Web Storage (`localStorage` / `sessionStorage`)
- **Dates & Validation:** `@js-temporal/polyfill`, Zod

---

## Contributing

Contributions are welcome!

### Adding a New Language
All translations live in `src/i18n/`:
1. Add the new locale code to `src/i18n/types.ts` and `src/domain/schemas.ts`.
2. Copy `src/i18n/en.ts` to `src/i18n/<code >.ts` and translate all keys.
3. Register the dictionary and plural rules in `src/i18n/index.ts`, then add the language option in `src/ui/DataPanel.tsx`.

---

## License

Released under the [MIT License](LICENSE).

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/day.png" alt="Day timeline view" width="220" />
  <img src="docs/screenshots/month.png" alt="Month calendar with shifts and events" width="220" />
  <img src="docs/screenshots/add-task.png" alt="Add task sheet" width="220" />
  <img src="docs/screenshots/balance.png" alt="Wheel of life balance view" width="220" />
  <img src="docs/screenshots/light-theme.png" alt="Light theme view" width="220" />
</p>
