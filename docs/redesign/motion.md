# PlanUI Motion Review Gate & Animation Inventory (Phase 4)

Reviewed against `review-animations` (`SKILL.md` + `STANDARDS.md`) across CSS tokens/stylesheets and all five GSAP `useGSAP()` set pieces on branch `design-overhaul`.

---

## Part 1 — Review Findings & Fixes

| Before | After | Why |
| --- | --- | --- |
| `* { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }` in `src/ds/ds.css:2769` | Scoped reduced-motion rules (`ds.css:2769-2820` + view CSS) converting transforms to `120ms` opacity fades | Global `0.01ms` wipe bypassed gentle reduced-motion fades (`STANDARDS.md:162-177`), turning `120ms` linear opacity transitions into jarring flashes |
| `.ds-sheet` applied `animation: ds-sheet-up` unconditionally (`src/ds/ds.css:2220`) | Moved `ds-sheet-up` and `ds-fade-in` strictly onto `[data-state='opening']` (`ds.css:2182-2185, 2226-2229`) | When dragging a sheet and releasing below threshold (`springBackToRest`), clearing `data-dragging` could replay the `100% -> 0` entrance keyframe |
| `.ds-undo-toast` used keyframe `@keyframes ds-undo-in` (`src/ds/ds.css:2625`) | Interruptible CSS `@starting-style` + `transition: opacity var(--dur-toast) var(--ease-out), transform var(--dur-toast) var(--ease-out)` (`ds.css:2625-2650`) | Sequential undo toasts must interrupt smoothly rather than restart or skip keyframes (`STANDARDS.md:79-96`) |
| `@keyframes ds-row-enter` animated `grid-template-rows: 0fr -> 1fr` on list item mount (`src/ds/ds.css:2572`) | GPU-only `opacity: 0 -> 1` + `transform: translate3d(0, 6px, 0) -> none` (`ds.css:2538-2541`) | Layout animations on initial list mounting force multi-row relayout; compositor-only translate + opacity eliminates layout thrash (`STANDARDS.md:112`) |
| `[data-press-kind='control'][data-pressed='true']` jumped abruptly via `transition-duration: 0ms !important; transform: scale(0.96);` | Smooth `transition: transform var(--motion-press) var(--ease-out); transform: scale(0.97);` (`ds.css:2599-2603`) | Asymmetric tactile press (`90ms` down, `150ms` release) feels natural instead of snapping visually (`STANDARDS.md:59`) |
| Dead `@keyframes ds-nav-icon-pop` + active SVG pop on bottom tabs (`src/ds/ds.css:2577`) | Removed pop animation on primary navigation | Primary nav switches repeat 100+/day and should respond crisply without decorative bounce (`STANDARDS.md:9-16`) |
| `.balance-score-pill` used `--motion-sheet-ease` (`cubic-bezier(0.32, 0.72, 0, 1)`) for color transition (`src/balance/balance.css:268`) | Changed to `transition: background-color 200ms ease, color 200ms ease` (`balance.css:268`) | Color/background shifts should use balanced `ease` rather than steep drawer deceleration (`STANDARDS.md:23`) |
| `@media (hover: hover)` rules lacked pointer precision checks across sheets, day timeline, assistant, projects | Gated all hover rules under `@media (hover: hover) and (pointer: fine)` | Touch screens and hybrid emulators fire sticky `:hover` on tap without `(pointer: fine)` (`STANDARDS.md:167-169`) |
| CSS `transition` overlapped GSAP on `.ds-check-circle`, `.ds-check-path`, `.ds-progress-fill`, `.drag-ghost` | Removed competing CSS `transition`/`animation` rules so GSAP exclusively drives those properties | Simultaneous CSS transition + GSAP tween creates double-easing drift and interrupted timelines |
| Hand-rolled 60fps `requestAnimationFrame` React state loops in `BalanceWheel.tsx` and opacity crossfade `setTimeout` in `AnimatedNumber.tsx` | Direct SVG/DOM ref `useGSAP()` tweens gated on actual state deltas (`BalanceWheel.tsx:95-218`, `AnimatedNumber.tsx:31-106`) | Zero per-frame React reconciliations, zero Dexie live-query re-triggering, automatic context cleanup via `useGSAP` |

---

## Part 2 — Verdict & Documented Exceptions

### Summary by Impact Tier
1. **Feel-breaking regressions:** None remaining. Eliminated `ease-in` curves, removed animation on keyboard `Ctrl+K` command palette (`DsCommandPalette.tsx`), removed bottom-nav icon pop, and fixed `.ds-sheet` drag-release keyframe replay.
2. **Missed simplifications:** Removed `.ds-num-crossfade` overlapping span DOM + timers and `.balance-wheel-avg-in/out` duplicate text elements; unified timing tokens in `src/ds/ds.css:101-133` and `src/ds/motion.ts:6-33`.
3. **Performance:** All frequent UI state changes and GSAP timelines use GPU compositor transforms/opacity (`scale`, `scaleX`, `translate3d`, `opacity`) or direct non-React DOM text/SVG attribute writes guarded by `prev*Ref` comparisons so unrelated Dexie `useLiveQuery` emissions cause zero animation work. Zero `ScrollTrigger`, zero pinning, zero Lenis, native scroll preserved.
4. **Interruptibility & timing:** Sheets animate over `300ms` open / `250ms` close (`--ease-drawer`); UI micro-interactions run `90ms–190ms` (`<= 200ms`); GSAP set pieces stay within `140ms–650ms` (`<= 700ms`); `.ds-undo-toast` uses interruptible `@starting-style` transitions (`280ms` `--ease-out`).
5. **Origin & cohesion:** `.ds-filter-menu` scales from `transform-origin: bottom left` (`scale(0.98)` -> `1`, never `scale(0)`), drag ghosts lift from `50% 50%` and settle from `0 0` onto the snapped grid slot, and editorial typography transitions share one calm stationery cadence.
6. **Accessibility:** Every CSS motion rule and all 5 GSAP hooks check `(prefers-reduced-motion: reduce)` via scoped `120ms` linear opacity fades and `isReducedMotion()` synchronous snaps. Hover styles are gated behind `@media (hover: hover) and (pointer: fine)`.

### Documented Exceptions
- **`grid-template-rows: 1fr -> 0fr` collapse** (`ds.css:369`, `goals.css:384`, `balance.css:131`): Deliberate swipe-delete / complete row exit uses accordion height collapse (`STANDARDS.md:112` documented exception; list mount entrance stays compositor-only `transform + opacity`).
- **SVG `stroke-dashoffset` (`pathLength={1}`) checkmark draw** (`DsIcon.tsx:266`, `ds.css:581`): Tiny `16px` check glyph draws ink over `220ms` inside the task check circle without layout or paint cascades.
- **SVG `d` + `fill` direct DOM path updates on `BalanceWheel`** (`BalanceWheel.tsx:95-218`): Animating outer wedge radius around the fixed `32px` compass center preserves concentric geometry cleanly; mutates the `<path>` `d` attribute directly inside `useGSAP()` without triggering React re-renders (`<= 600ms` intro once/session, `320ms` update).
- **`box-shadow` transitions on drag settle** (`balance.css:191,197`, `projects.css:263,269`, `month.css:549,555`): Only activates on `[data-reordering='true']` / `[data-settling='true']` for `180ms` during explicit reorder drop transitions, never during scroll or idle interaction.
- **Timeline `width` lock / drop target sizing during drag projection** (`DragController`): Width of timeline drag target mirrors lane count computed before drag settle (`opacity + transform` animate during `playSettleGhost`, width writes once at drop start).

**Decision: Approve.**

---

## Part 3 — Complete Animation Inventory

| Animation / Selector | File | Engine | Trigger | Animated Properties | Duration | Easing | Reduced Motion |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Task check ring & ink (`DsCheckCircle`) | `src/ds/DsIcon.tsx` (`:240-310`) | GSAP (`useGSAP`) | `checked` prop flip (`false <-> true`, never on Dexie unchanged) | `scale` (`1 -> 1.12 -> 1`), SVG `strokeDashoffset` (`1 <-> 0`) | `260ms` check / `140ms` uncheck | `power3.out`, `power2.out` | Synchronous `gsap.set`, no bounce |
| Progress bar fill (`DsProgress`) | `src/ds/DsPrimitives.tsx` (`:18-92`) | GSAP (`useGSAP`) | Initial mount (`ratio > 0`) & `value` delta | `transform: scaleX` | `480ms` mount / `420ms` update | `expo.out`, `power3.out` | Synchronous `gsap.set(scaleX)` |
| Number count-up & swap (`DsAnimatedNumber`) | `src/ds/AnimatedNumber.tsx` (`:31-106`) | GSAP (`useGSAP`) | `animateOnMount` (`GoalCard`, sphere score) or formatted change | Direct `textContent` interpolation; non-numeric `opacity, y` | `480ms` mount / `420ms` update / `160ms` text | `power3.out` | Immediate `el.textContent = formatted` |
| Balance wheel draw-in & update (`BalanceWheel`) | `src/balance/BalanceWheel.tsx` (`:78-218`) | GSAP (`useGSAP`) | Session-first mount (`!hasWheelIntroPlayed()`) & `targetSignature` / `averageLabel` change | Direct `<path d>` & `fill`, `<path>` `opacity`, center `<text>` `scale, opacity` | `<= 600ms` intro (`380ms` + <=`220ms` stagger); `320ms` update; `240ms` avg pulse | `power3.out` | Immediate `d`/`fill`/`opacity: 1`, `markWheelIntroPlayed()` |
| Timeline drag lift & drop settle (`DragController`) | `src/drag/controller.ts` (`:130-156, 228-246, 300-342`) | GSAP (`gsap.fromTo/set`) | Long-press `start()`, pointer `paint()`, drop `playSettleGhost()` | `transform` (`x, y, scale, scaleX, scaleY`), `opacity` | `150ms` lift / `220ms` settle | `power3.out` | `gsap.set` at lift; immediate `hide()` on drop |
| Current-time indicator (`TimelineDaySection`) | `src/timeline/TimelineDaySection.tsx` (`:96-143`) | GSAP (`useGSAP`) | Today timeline reveal & minute `nowMarker.label` change | `.timeline-now-line` `scaleX`, `.timeline-now-badge` `opacity, scale`, `.timeline-now-halo` `scale, opacity` | `450ms` line / `240ms` badge / `580–650ms` halo | `expo.out`, `power3.out` | Static `opacity: 0.22` halo, no draw |
| Control press feedback (`[data-press-kind='control']`) | `src/ds/ds.css` (`:2599-2603`), `src/styles.css` (`:124`) | CSS Transition | Pointer down / release | `transform: scale(0.97)` | `90ms` down / `150ms` release | `--ease-out` | `transform: none !important`, `opacity` `120ms` |
| Tab pane cross-transition (`.tab-pane`) | `src/styles.css` (`:206-207`) | CSS Transition | Top-level navigation tab change (`Day`, `Month`, `Projects`, `Strategy`, `Wishes`) | `opacity`, `transform: translate3d(0, 4px, 0)` | `150ms` | `--ease-out` | `transform: none`, `120ms linear` opacity fade |
| Bottom sheet open/close & backdrop (`.ds-sheet`, `.ds-sheet-backdrop`) | `src/ds/ds.css` (`:2182-2246`) | CSS Keyframes + Transition + Euler Spring | `data-state='opening' | 'closing'`, drag release spring (`motion.ts`) | `transform: translate3d(0, 100%, 0)`, `opacity` | `300ms` open / `250ms` close | `--ease-drawer` (`cubic-bezier(0.32, 0.72, 0, 1)`) | `ds-fade-in` / `ds-fade-out` `120ms linear` |
| Undo toast (`.ds-undo-toast`) | `src/ds/ds.css` (`:2625-2650`) | CSS `@starting-style` + Transition | Destructive/complete action toast mount | `opacity`, `transform: translate3d(0, 8px, 0) scale(0.985)` | `280ms` (`--dur-toast`) | `--ease-out` | `transform: none`, `opacity` `120ms linear` |
| List row mount & swipe collapse (`.ds-row-wrap`, `.goal-card-shell`, `.proj-card-swipe`, `.balance-sphere-item`) | `ds.css`, `goals.css`, `projects.css`, `balance.css` | CSS Keyframes + Transition | New item entry (`[data-entering='true']`), swipe delete/complete (`[data-collapsing='true']`) | Entry: `opacity, translate3d(0, 6px, 0)`; Exit: `grid-template-rows, opacity` | `190ms` | `--ease-out` | `ds-fade-in` + `120ms linear` opacity |
| Stack screen push/pop (`DsStackTransition`) | `src/ds/ds.css` (`:2484-2520`), `src/ds/StackTransition.tsx` | CSS Keyframes | Folder -> Project navigation push/pop (suppressed on iOS swipe-back) | `transform: translate3d(±30%..100%, 0, 0)`, scrim `opacity` | `300ms` | `--ease-drawer` | React bypasses stack layer + `120ms` fade |
| Filter menu reveal (`.ds-filter-menu`) | `src/ds/ds.css` (`:2523-2526, 2593-2596`) | CSS Keyframes | Bottom dock filter popover mount | `opacity, transform: translate3d(0, 6px, 0) scale(0.98)` (`bottom left`) | `180ms` | `--ease-out` | `ds-fade-in` `120ms linear` |
| Month title, shell open/close, day pulse | `src/styles.css` (`:200-201`), `src/month/month.css` (`:36-42, 179-181`) | CSS Keyframes | Month grid navigation & tapped day feedback | `opacity`, `translate3d(0, 16px, 0)`, `scale(0.94)` | `180ms` / `280ms` / `240ms` / `160ms` | `--ease-out`, `--ease-drawer` | `ds-fade-in/out` `120ms`, pulse `none` |
| Command palette (`Ctrl+K`) | `src/ds/DsCommandPalette.tsx` | Instant (No Animation) | Keyboard shortcut (`Ctrl/Cmd+K`) or sidebar search trigger | None | `0ms` | Instant | Instant |
