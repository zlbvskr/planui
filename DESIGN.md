---
name: PlanUI Design System
version: "2.0"
defaultTheme: dark
colors:
  canvas: "#000000"
  surface: "#0D0D10"
  surfaceElevated: "#141418"
  surfaceRecessed: "#070709"
  subtle: "#18181D"
  borderSubtle: "rgba(255, 255, 255, 0.08)"
  borderStrong: "rgba(255, 255, 255, 0.16)"
  textPrimary: "#F2F2F5"
  textSecondary: "#9A9AA3"
  textMuted: "#878792"
  textDim: "#5E5E68"
  accentSolidBg: "#F2F2F5"
  accentSolidFg: "#000000"
  lightCanvas: "#F4F4F5"
  lightSurface: "#FFFFFF"
  lightElevated: "#FAFAFB"
  lightRecessed: "#EBEBEF"
  lightSubtle: "#EFEFF1"
  lightBorderSubtle: "rgba(17, 17, 19, 0.08)"
  lightBorderStrong: "rgba(17, 17, 19, 0.16)"
  lightTextPrimary: "#111113"
  lightTextSecondary: "#5A5A63"
  lightTextMuted: "#666670"
  lightAccentSolidBg: "#111113"
  lightAccentSolidFg: "#FFFFFF"
  danger: "#F87171"
  lightDanger: "#B91C1C"
  warning: "#F59E0B"
  lightWarning: "#B45309"
  success: "#22C55E"
  lightSuccess: "#15803D"
  memory: "#8B7CF6"
  lightMemory: "#5B46E5"
typography:
  display: "'Onest Variable', Onest, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
  sans: "'Onest Variable', Onest, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace"
rounded:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  pill: "9999px"
spacing:
  unit: 4
  cardPad: "16px"
  bentoGap: "16px"
  bentoGapDesktop: "24px"
  sidebarWidth: "240px"
  railWidth: "320px"
  maxShellWidth: "1440px"
components:
  - DsShell
  - DsSidebar
  - DsInspectorRail
  - DsCard
  - DsRow
  - DsPillButton
  - DsBadge
  - DsBottomDock
  - DsBottomSheet
  - DsCommandPalette
  - DsSectionHeader
---

# PlanUI Design System

## Overview
PlanUI uses an **OLED Monochrome Bento** visual system with pure `#000000` dark canvas as default and an exact `#F4F4F5` monochrome light theme as secondary mode. Hierarchy comes from tonal surface contrast (`recessed -> canvas -> surface -> elevated -> subtle`), crisp `1px` hairline borders, `Onest Variable` typography with `tabular-nums` alignment, and disciplined whitespace rather than decorative gradients or heavy shadows.

## Colors
### OLED Dark (Default)
- **Canvas**: `#000000` (`--bg-canvas`) — true OLED black ground.
- **Surface**: `#0D0D10` (`--bg-surface`) — floating sidebar, primary Bento containers, cards, bottom dock.
- **Elevated Surface**: `#141418` (`--bg-surface-elevated`) — bottom sheets, contextual drawers, modal dialogs, active switches.
- **Recessed Surface**: `#070709` (`--bg-surface-recessed`) — locked dependency slots, inactive schedule lanes.
- **Subtle Fill**: `#18181D` (`--bg-subtle`) — inputs, pill filters, hover fills, keyboard keycaps.
- **Hairline Borders**: `rgba(255, 255, 255, 0.08)` subtle, `rgba(255, 255, 255, 0.16)` focus/active/strong.
- **Ink**: `#F2F2F5` soft-white primary (avoids OLED smearing), `#9A9AA3` secondary, `#878792` accessible muted labels (`>= 4.5:1` on dark surfaces); `#5E5E68` reserved strictly for non-text structural ticks/icons.
- **Solid Accent**: `#F2F2F5` fill with `#000000` ink for primary CTAs, active nav highlights, and selected toggle pills.

### Monochrome Light (Secondary)
- **Canvas**: `#F4F4F5` (`--bg-canvas`).
- **Surface**: `#FFFFFF` (`--bg-surface`) with `#FAFAFB` (`--bg-surface-elevated`) and `#EBEBEF` (`--bg-surface-recessed`).
- **Subtle Fill**: `#EFEFF1` (`--bg-subtle`).
- **Hairline Borders**: `rgba(17, 17, 19, 0.08)` subtle, `rgba(17, 17, 19, 0.16)` strong.
- **Ink**: `#111113` primary, `#5A5A63` secondary, `#666670` muted (`>= 4.5:1` even inside `#EFEFF1`).
- **Solid Accent**: `#111113` fill with `#FFFFFF` ink.

### Semantic Accents
Use semantic hues **only** for critical states and small badges — never as decorative card fills:
- **Danger / Overdue / Hard Reset**: `#F87171` (dark) / `#B91C1C` (light).
- **Warning / Waiting / Early Unlock**: `#F59E0B` (dark) / `#B45309` (light).
- **Success / Synced / Completed**: `#22C55E` (dark) / `#15803D` (light).
- **AI Memory / Assistant Context**: `#8B7CF6` (dark) / `#5B46E5` (light).

## Typography
- **Primary Font**: `'Onest Variable', Onest, system-ui, -apple-system, sans-serif` (offline-bundled via `@fontsource-variable/onest` with full Cyrillic & Latin coverage).
- **Monospace**: `ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace` for keycaps, debug/version details, and raw code hints.
- **Scale & Metrics**:
  - Hero / Active Metric: `24px–28px` (`1.5rem–1.75rem`), weight `600`, `-0.02em` tracking.
  - Page Header (`h1`): `22px–24px` (`1.375rem–1.5rem`), weight `600`, `-0.02em` tracking.
  - Card / Sheet Title (`h2`/`h3`): `15px–17px` (`0.9375rem–1.0625rem`), weight `600`.
  - Body & Row Label: `14px–15px` (`0.875rem–0.9375rem`), weight `400–500`, line-height `1.45`.
  - Secondary / Caption: `12px–13px` (`0.75rem–0.8125rem`), line-height `1.4`.
  - Minimum UI Text / Section Micro-Labels: `11px` (`0.6875rem`) floor across the entire app — never smaller.
- **Numeric Discipline**: `font-variant-numeric: tabular-nums` on every clock, timeline hour tick, calendar cell number, currency budget, counter badge, and progress percentage.

## Layout
- **4px Base Grid**: Spacing primitives step cleanly along `4, 8, 12, 16, 20, 24, 32px`.
- **Responsive Breakpoints**:
  - **Mobile (`< 900px`)**: Single-column OLED Bento flow, `12px–16px` horizontal padding, compact sticky header (`52px`), expandable bottom sheets (`useBottomDrawer`), and floating bottom dock (`day`, `month`, `projects`, `strategy`, `wishes`).
  - **Compact Desktop / Tablet (`900px–1199px`)**: Persistent `240px` floating Bento left sidebar + fluid center workspace; contextual inspector opens as docked right sheet when triggered.
  - **Full Desktop (`>= 1200px`, tested at `1440×900`)**: 3-column Bento shell constrained to `1440px` max width (`24px` outer padding, `16px–24px` column gap):
    1. Floating **Left Sidebar (`240px`)**: Brand mark + `Ctrl/⌘+K` search trigger pill + full-width high-contrast `+ New Task` CTA pill + section navigation with right-aligned tabular counts + quick Folder/Wish links + bottom sync status, AI Assistant trigger, Theme quick-toggle, and Settings row.
    2. **Center Workspace (`minmax(0, 1fr)`)**: Clean screen header + subtitle + filter chips + spacious Bento grid (`grid-template-columns: repeat(auto-fit, minmax(300px, 1fr))`) or full-height Day/Month canvas.
    3. **Contextual Right Inspector (`300px–340px`)**: Screen-aware inspector rail (`Ready/На часі` + `TaskDetails` on Day, selected task/stage inspector or dependency summary on Projects, `Upcoming + Shifts` on Month, Sphere editor on Balance, Goal editor on Goals, Priority/Folder summary on Wishes, or docked `400px` AI Assistant drawer).

## Elevation & Depth
- **Dark Mode**: Zero blurry box shadows (`shadow-none`). Depth relies strictly on surface contrast (`#000000` -> `#0D0D10` -> `#141418`) plus `1px solid rgba(255, 255, 255, 0.08)` hairlines. Only transient floating popovers/command palettes use subtle scrim + `1px` `--border-strong`.
- **Light Mode**: Clean tonal contrast (`#F4F4F5` -> `#FFFFFF`) with `1px solid rgba(17, 17, 19, 0.08)` hairlines and ultra-light `0 1px 2px rgba(17, 17, 19, 0.04)` surface lift where floating above canvas.
- **No Nested Cards**: Inside any `DsCard` or Bento container, nested groups use hairline dividers or subtle flat `.ds-panel-inset` bands without extra rounded boxes, borders, or stacked elevation.
- **No Left Side-Tab Stripes**: Timeline blocks, routine badges, and list rows use crisp top/full hairlines, quiet dot indicators, or monochrome pill tags — never `3px` colored left stripes (`side-tab`).

## Shapes
- Outer Bento containers & sheets: `16px–20px` (`--ds-r-xl` / `--ds-r-card`).
- Standard cards & panels: `12px–16px`.
- Row items, inputs, and search fields: `8px–12px`.
- Action buttons, filter pills, status badges, and nav indicators: `9999px` full pill.
- Transitions: single smooth deceleration curve `cubic-bezier(0.22, 1, 0.36, 1)` (`160ms–240ms`), zero overshoot/bounce curves, and `:active { transform: scale(0.98) }` tactile press feedback.

## Components
- **DsShell**: Adaptive layout coordinator switching seamlessly between Mobile Header + Bottom Dock and Desktop 3-Column Bento Shell without re-mounting view state.
- **DsSidebar**: Persistent desktop navigation rail matching the reference Bento structure with keyboard-searchable quick jump (`Ctrl/⌘+K`).
- **DsInspectorRail**: Contextual right panel slot populated declaratively by the active route on `>= 900px`/`1200px` viewports.
- **DsBottomSheet**: True bottom-anchored sheet on mobile; crisp elevated side-drawer or centered command modal on desktop, keyboard `Escape` dismissible with explicit `:focus-visible` outlines.
- **DsBadge**: Flat semantic pill (`neutral`, `solid`, `success`, `warning`, `danger`, `memory`, `locked`) with `>= 11px` legible typography and `tabular-nums`.

## Do's and Don'ts
- **Do** keep all color, spacing, radius, and typography tokens centralized in `src/ds/ds.css`.
- **Do** verify keyboard navigation (`Tab`, `Ctrl/⌘+K`, `Escape`), WCAG AA contrast (`>= 4.5:1`), and zero horizontal overflow on both `390×844` and `1440×900`.
- **Don't** hardcode hex colors inside screen CSS/TSX files, stack cards inside cards, use `font-size < 11px`, or animate with bounce/elastic easing.
- **Don't** add XP, streaks, badges, subjective energy filters, or decorative empty-state artwork.
