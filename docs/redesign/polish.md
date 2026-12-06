# PlanUI Visual Polish Log (Phase 5)

Audited rendered production builds (`vite preview` at `http://127.0.0.1:4174/planui/`) with realistic populated Ukrainian data across Desktop (`1440×900`) and Mobile (`390×844`), in Dark (`Evening Slate`) and Light (`Cotton Alabaster`) themes.

---

## Round 1 — 5 Weakest Points Found & Fixed

1. **Redundant `"Проєкти"` Breadcrumb & Horizontally Clipped Filter Chips in `Projects` / `Wishes` (`desktop-light-projects`, `mobile-dark-projects`, `desktop-dark-wishes`)**
   - **Observed:** On desktop `Projects` folder view, `.bento-inline-toolbar` still rendered a secondary `"Проєкти"` eyebrow immediately below the `< Проєкти` header back bar; the 6 lifecycle pills (`Активні 1 … Усі 2`) clipped mid-pill instead of wrapping cleanly on wide `1440px` screens; `.bento-metric-cell` numerals (`1` vs `1`) drifted vertically when `"Обмежений режим"` wrapped to two lines; and in `Wishes`, 7 filter chips pushed `+ Додати` onto row 2.
   - **Fix:** Removed redundant folder eyebrow from `ProjectsView.tsx:915`; wrapped `.proj-filter-bar .ds-chip-row-scroll` on `@media (min-width: 900px)` in `src/projects.css`; aligned `.bento-metric-cell` numerals cleanly to a uniform bottom baseline in `src/ds/bento.css`; and anchored `+ Додати` (`flex-shrink: 0`) top-right beside wrapping `.bento-month-toolbar-group` chips in `src/ds/bento.css`.

2. **Day Shift Caption Colliding Behind Afternoon Task Cards & Tight Mobile Shift Strip (`mobile-light-day`, `desktop-dark-day`)**
   - **Observed:** Because `.shift-bg-caption` used `position: sticky; top: 6px;`, scrolling down to the current `15:00–18:00` timeline window pinned `"Денна"` directly behind the `15:00` task card dot and title. Under `mobile`, Sunday shift hours (`09-18`) sat close to the bottom nav hairline.
   - **Fix:** Changed `.shift-bg-caption` to `position: relative; top: auto; opacity: 0.78;` in `src/styles.css` so it stays cleanly anchored to the shift start (`09:00`), and increased `.week-day` bottom padding/min-height (`min-height: 50px; padding: 3px 0 5px; gap: 2px;`).

3. **Cramped `.ds-quick-input` Autofocus Ring (`mobile-dark-new-task`) & Mis-Semantic `aria-pressed="true"` on Action Chips**
   - **Observed:** When `Нове завдання` opened, autofocus triggered a tight rectangular `:focus-visible` outline (`3px` offset) hugging the text glyphs right above the `Підпункти` container. Meanwhile CTA `+ Додати` chips rendered with `aria-pressed="true"` because `DsChip` treated `active` styling identically to pressed toggle pills.
   - **Fix:** Added comfortable padding (`10px 12px`) and clean field-radius `:focus-visible` framing on `.ds-quick-input` in `src/ds/ds.css`, added `action?: boolean` (`data-action-chip="true"`, omitting `aria-pressed`) on `DsChip` across all `+ Додати` / `+ Нова подія` CTA buttons, and strengthened `.ds-chip-scroll-fade` right fade (`36px`) for overflowing mobile chip strips.

4. **Left-Edge Month Axis Clipping on `Goals` Timeline (`mobile-dark-goals`, `mobile-light-goals`)**
   - **Observed:** Centering Today in the `390px` timeline viewport scrolled the previous month divider slightly left of `0`, slicing `"лист"` to `"ист"`.
   - **Fix:** Wrapped `.goals-tick` text in `<span className="goals-tick-label">` (`position: sticky; left: 0.75rem;`) inside `src/goals/GoalsTimeline.tsx` and `src/goals/goals.css` so partial month headers stick legibly until scrolled out of frame.

5. **Legacy `"OLED"` Label Remaining in Dark Theme Toggle (`desktop-dark-*`)**
   - **Observed:** The bottom-left theme switcher pill still read `"OLED Темна"` despite moving to the warmer Evening Slate / Archival Folio palette.
   - **Fix:** Updated `shell.themeDark` / `shell.switchToDark` in `src/i18n/uk.ts` and `src/i18n/en.ts` to `'Темна'` / `'Dark'`.

---

## Round 2 — 5 Weakest Points Found & Fixed

1. **ISO Deadline Date Wrapping (`2026-\n12-31`) & Truncated Inspector Folder Titles (`desktop-dark-goals`, `desktop-dark-wishes`)**
   - **Observed:** Right-inspector milestone rows (`.bento-inspector-milestone-btn`) forced single-line ellipsis on titles while allowing ISO dates (`2026-12-31`) to wrap awkwardly across two lines (`2026-` / `12-31`), and `"Подорожі та обов'язкові витрати"` clipped mid-word (`"в..."`).
   - **Fix:** Added `.bento-inspector-milestone-title` (2-line clamp with clean word wrapping) and `.bento-inspector-milestone-meta` (`white-space: nowrap; flex-shrink: 0;`) in `src/ds/bento.css`, applied in `src/goals/GoalsView.tsx` and `src/wishes/WishesView.tsx`, and widened `.goals-timeline-canvas` right padding (`3rem`) so the final month tick (`бер`) stays clear of the fade mask.

2. **Transient Mid-Count Sphere Score Badge on `Goals` Mount (`GoalsView.tsx`)**
   - **Observed:** Enabling `animateOnMount` on static sphere score pills caused `"7"` (`Рух і харчування`) to count `0 -> 7` on tab mount, briefly rendering wrong numbers like `"6"` during initial display.
   - **Fix:** Removed `animateOnMount` from the sphere balance score badge in `src/goals/GoalsView.tsx:273` while preserving live GSAP interpolation whenever scores update (and keeping `animateOnMount` on `GoalCard` progress percentages).

3. **Narrow Title Wrapping Next to `На часі` Inspector Badges (`desktop-dark-day`)**
   - **Observed:** Center-aligned `.ds-row-trailing` (`Відкриває 3`) beside 3-line task titles squeezed `"Перевірити / клавіатурну / навігацію Ctrl+K, Т..."` visually against the wide badge.
   - **Fix:** Top-aligned `.bento-ready-inline-list .ds-row-trailing` (`align-self: flex-start; margin-top: 2px;`) and tightened inline badge padding/type (`font-size: 0.6875rem; padding: 2px 7px;`) in `src/ds/bento.css`.

4. **Thick Native Scrollbar Chrome Inside Modal Sheets (`desktop-dark-settings`)**
   - **Observed:** On Windows desktop, overflowing `.ds-sheet-body` dialogs rendered the thick light-grey native browser scrollbar against dark folio sheets.
   - **Fix:** Added subtle token-matched `scrollbar-width: thin` + `6px` `--ds-line-strong` thumb styling to `.ds-sheet-body` in `src/ds/ds.css`.

5. **Duplicate Bottom-Dock Filter Trigger on Mobile `Projects` Root & Folder List Views (`mobile-dark-projects`)**
   - **Observed:** On mobile `Projects` root and folder list views, `LifecycleFilterBar` already displayed all status chips inline at the top while the bottom dock duplicated an `Активні v` menu button beside the `+` FAB.
   - **Fix:** Conditionally hid `.ds-filter-anchor` in `src/ProjectsView.tsx` whenever the inline `LifecycleFilterBar` is already shown (`root` or `folder` `list` view), keeping the right-aligned `+` FAB in place.
