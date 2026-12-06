# PlanUI UI & Motion Redesign — Phase 0 Audit (`design-overhaul`)

## 1. Environment & Recon Notes

- **Branch:** `design-overhaul` created from `main` at commit `57cb8f7` (`feat: enable multi-user support with tenant isolation`).
- **Tooling Note:** `bun` is not installed on this Windows workstation; checks and Vite builds ran on **Node.js `v26.14.0`** and **`npm.cmd v11.21.3`** (matching CI `.github/workflows/deploy.yml`).
- **Screenshot Reference Note:** `docs/screenshots/README.md` does not exist in the repository; all 32 baseline screenshots were captured cleanly via local Vite dev server (`http://localhost:3000/?demo=1&theme=dark|light`) in the headless browser subagent.
- **Note on `?demo=1&reset=1`:** Navigating with `&reset=1` raised an uncaught promise rejection at `src/main.tsx` during IndexedDB reset before first boot, whereas loading `?demo=1&theme=dark` / `?demo=1&theme=light` seeded cleanly with **0 console errors and 0 console warnings** across all 32 captured views.

---

## 2. Baseline Verification & Bundle Sizes (`main` / `57cb8f7`)

| Check / Asset | Baseline Measurement | Notes |
| :--- | :--- | :--- |
| `tsc --noEmit` | **0 errors** | Clean pass |
| `node scripts/test.mjs` | **90 / 90 passed** (3 suites) | Clean pass |
| `vite build` | **1.01s**, 346 modules, **PWA 25 entries (2649.74 KiB)** | `dist/sw.js` & `manifest.webmanifest` generated |
| `dist/assets/index-*.js` | 1,687.77 kB raw · **435.43 kB gzip** | Main app + React views + `@google/genai` + `firebase` |
| `dist/assets/app-i18n-*.js` | 291.02 kB raw · **84.18 kB gzip** | `uk` + `en` dictionaries |
| `dist/assets/vendor-react-*.js` | 210.39 kB raw · **65.73 kB gzip** | React 19.3.1 + ReactDOM |
| `dist/assets/vendor-dexie-*.js` | 98.99 kB raw · **31.72 kB gzip** | Dexie 4.4.7 |
| `dist/assets/vendor-zod-*.js` | 87.29 kB raw · **24.80 kB gzip** | Zod 4.6.7 |
| `dist/assets/workbox-window.*.js` | 5.65 kB raw · **2.20 kB gzip** | PWA registration |
| `dist/assets/rolldown-runtime-*.js` | 0.59 kB raw · **0.35 kB gzip** | Bundler runtime |
| **Total JS Bundle (gzip)** | **644.41 kB gzip** | Baseline pre-GSAP target (+80 KB cap) |
| **Total CSS Bundle (gzip)** | **29.10 kB gzip** (170.54 kB raw) | `ds.css`, `bento.css`, `styles.css`, screen CSS |
| **Bundled Fonts (`.woff2`)** | **144.91 kB raw** across 7 files | `@fontsource-variable/onest` `5.3.1` |

---

## 3. BEFORE Screenshot Inventory (`docs/redesign/before/`)

Captured **32 PNG files** (8 screens × 2 themes × 2 viewports) at `1440×900` (`desktop`) and `390×844` (`mobile`), with **0 console errors**, **0 console warnings**, and **0 horizontal overflow**:

- `desktop-dark-{day,new-task,month,projects,goals,balance,wishes,settings}.png` (8)
- `desktop-light-{day,new-task,month,projects,goals,balance,wishes,settings}.png` (8)
- `mobile-dark-{day,new-task,month,projects,goals,balance,wishes,settings}.png` (8)
- `mobile-light-{day,new-task,month,projects,goals,balance,wishes,settings}.png` (8)

---

## 4. The 10 Weakest Design & Motion Points

### 1. Stark Cold Monochrome Palette Lacks Calm Paper-Planner Warmth
- **Evidence:** `src/ds/ds.css:4-16` (`#000000` canvas, `#0D0D10` surface, pure white `#F2F2F5` solid pills) and `src/ds/ds.css:115-129` (`#F4F4F5` cool grey + `#FFFFFF` / `#111113`); confirmed in `desktop-dark-projects.png`, `desktop-light-day.png`, and `mobile-light-wishes.png`.
- **Issue:** While crisp, true `#000000` paired with cool blue-grey neutrals (`#18181D`, `#F4F4F5`) reads as a clinical developer utility or terminal rather than a calm, focused, tactile paper planner. In Dark mode especially, full `#F2F2F5` fills (e.g., `+ Нова задача` CTA in sidebar and `Увійти через Google` in `desktop-dark-settings.png`) create harsh glare hotspots.

### 2. Single-Family Typography (`Onest`) Without Editorial Hierarchy or Display Voice
- **Evidence:** `src/ds/ds.css:18,185-226`, `src/ds/bento.css:419-426`, `index.html`, and `package.json:17`.
- **Issue:** Every screen title (`h1` `День`, `Проєкти`, `Стратегія`), calendar month header (`Грудень 2026`), card heading, and metadata uses the exact same geometric sans face (`Onest Variable`). Page headers lack the calm editorial warmth of a bespoke planner, and `tabular-nums` alignment on time ticks (`09:00`..`23:00`), counters, and balances lacks contrast against display headers.

### 3. Hierarchy Confusion & Redundant Chrome in `Projects` Folder View (`mobile-dark-projects.png`, `desktop-dark-projects.png`, `desktop-light-projects.png`)
- **Evidence:** `src/ProjectsView.tsx`, `src/ds/bento.css:785-793`, `src/projects.css`.
- **Issue:** Opening a folder (`Робота та продукт`) stacks **four** redundant navigation/mode layers simultaneously:
  1. Top back bar `< Проєкти` + subtitle `Ієрархія місій і граф залежностей`
  2. Duplicate breadcrumb `Робота та продукт` + `● Робота та продукт 2 проєкти` header
  3. Full-width stretched `Список | Карта` segmented bar (`~700px` wide on desktop for 2 short words!)
  4. Duplicate filter controls on mobile (horizontal pills *plus* bottom dock `Активні v` chip in `mobile-dark-projects.png`).
  Inside expanded cards, subtask items look like unstyled plain text inside a flat darker inset rectangle with no clear touch separation or status rhythm.

### 4. Visual Noise & Clipped Typography on `Goals` Timeline (`mobile-dark-goals.png`, `desktop-dark-goals.png`)
- **Evidence:** `src/goals/goals.css:60-140`, `src/goals/GoalsTimeline.tsx`.
- **Issue:** On narrow screens (`390×844`), the left axis tick (`листопад`) clips to `...ист`, long Ukrainian bar labels (`Резервний фонд оновлення робочої...`, `Прочитати 16 книг з системної інже...`) truncate harshly mid-word, the red vertical `Сьогодні` rule cuts straight behind rounded pill caps creating seam artifacts, and sphere rating badges render in saturated yellow-green (`7`) that clashes visually with the monochrome paper palette.

### 5. Flat, Static `Desktop` Right Inspector & Settings Priority Inversion (`desktop-dark-projects.png`, `desktop-dark-settings.png`, `mobile-light-settings.png`)
- **Evidence:** `src/ds/bento.css:464-489,993-1018`, `src/ui/DataPanel.tsx`, `src/ds/ds.css:284-292`.
- **Issue:**
  - When no project task is selected, the right inspector shows two giant empty `0 / 0` summary boxes and passive gray instructional text.
  - Narrow `320px` Day `На часі` rail clips Ukrainian task titles aggressively (`Перевірити клавіатурну...`, `Створити повний JSON-бекап і перевірити зворотну сумісніс...`) and displays a raw browser disclosure arrow `▶ Фільтри`.
  - Settings opens directly onto an oversized ALL-CAPS `АКАУНТ І СИНХРОНІЗАЦІЯ` banner and full-width solid `Увійти через Google` button, pushing primary user preferences (Theme, Language, Time Format, Backup) below the fold.

### 6. Unstructured `New Task` Sheet Chrome (`desktop-dark-new-task.png`)
- **Evidence:** `src/ready/AddReady.tsx:92-120+`, `src/ds/ds.css`.
- **Issue:** The primary quick-input uses an unbordered rule-only box above a heavy dark rounded subtask box, exposing a raw `▶ Контекст і розмір кроку` triangle toggle and detached `Дата` / `Час` pills separated from an inactive grey `Створити` CTA pill. Form field treatments vary abruptly between borderless underlines and bordered pills within a single compact modal.

### 7. Motion Curve & Duration Violations (`src/ds/ds.css`, `src/ds/motion.ts`)
- **Evidence:** `src/ds/ds.css:92-112`, `src/ds/motion.ts:6-33`.
- **Issue:**
  - `--motion-sheet-ease` and `MOTION.sheet.ease` use weak `cubic-bezier(0.22, 1, 0.36, 1)` and `MOTION.small.ease` uses `cubic-bezier(0.2, 0, 0, 1)` rather than crisp strong UI curves (`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`).
  - Sheet durations in CSS (`220ms` open / `190ms` close in `ds.css:93-94`) fall below the target `250–350ms` sheet window and mismatch TS `MOTION.sheet.openMs` (`260ms` / `220ms` in `motion.ts:9-10`), causing animation/timeout drift!
  - Bottom nav active icon uses `@keyframes ds-nav-icon-pop` (`ds.css:2315,2476-2480`), animating on a frequent primary nav action instead of clean instant state or subtle micro-feedback.

### 8. Non-Interruptible Keyframe Animations on Rapid UI & Missing Stagger Cohesion
- **Evidence:** `src/ds/ds.css:2081-2166,2461-2597`, `src/ds/ds.css:2389-2428`.
- **Issue:** Bottom sheets (`.ds-sheet`, `.ds-sheet-backdrop`), Undo toast (`.ds-undo-toast` `animation: ds-undo-in`), filter menus (`.ds-filter-menu` `animation: ds-menu-in`), and month header fades (`styles.css:199`) rely on CSS `@keyframes` that restart from zero if triggered rapidly instead of interruptible CSS transitions (`@starting-style` / state-driven transforms). List entrances lack subtle staggered rhythm (`ds-row-enter` fires uniformly all at once and mixes `grid-template-rows: 0fr -> 1fr` layout animation on mount!).

### 9. Ungated `:hover` Selectors & Press Scale Inconsistency on Touch Devices
- **Evidence:** `src/ds/ds.css:2538-2547`, `src/styles.css:393,567,706`, `src/ds/bento.css:519-532,756,1020`.
- **Issue:** Multiple `:hover` rules across CSS files only specify `@media (hover: hover)` without `and (pointer: fine)` (which touch devices/emulators can trigger as sticky hovers). Meanwhile `.ds-btn` / press handlers apply `scale(0.96)` (`press.ts` + `ds.css:2540`) with `transition-duration: 0ms !important` on pointerdown (abrupt jump) rather than smooth `100–160ms` tactile deceleration (`scale(0.97)`). Additionally `.timeline-now` (`src/ds/ds.css:438-442`) has static rendering with zero subtle pulse/focus indicator and `.drag-ghost` (`src/drag/drag.css:3-4` + `src/drag/controller.ts:36,291-309`) swaps abruptly from DOM drag to CSS transition without spring/GSAP lift & settle polish.

### 10. Hand-Rolled JS `requestAnimationFrame` Set-Piece Animations Instead of GSAP (`useGSAP`)
- **Evidence:** `src/balance/BalanceWheel.tsx:90-239`, `src/balance/wheelAnimation.ts:1-68`, `src/ds/AnimatedNumber.tsx:1-72`, `src/ds/DsPrimitives.tsx:17-61`.
- **Issue:**
  - `BalanceWheel.tsx` drives its entire sector draw-in and rating updates via a manual `requestAnimationFrame` React state loop (`setRenderedVisuals(next)` on every frame!), forcing full React SVG path reconciliation ~60 times/second during animation.
  - `DsAnimatedNumber` only performs a flat two-layer opacity fade without real numeric count-up for balances, ratings, or percentages.
  - Progress bars (`DsProgress`) toggle a double-rAF class for `scaleX` and task completion checkmarks (`ds-check-pop`) use basic keyframe scaling rather than coordinated, reduced-motion-aware GSAP `useGSAP()` set pieces with automatic context cleanup (`revert()`) and strictly zero re-triggers on Dexie live-query updates.
