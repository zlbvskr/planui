<!-- impeccable:product-schema 1 -->

# PlanUI

Personal mission-driven daily, project, and strategic life planner designed as a calm local-first PWA and desktop Bento workspace.

## Platform
web

## Target Users & Context
- Single-owner personal productivity system synchronized across Android/iOS PWA (`390×844` portrait) and desktop browsers (`1440×900`+ widescreen).
- Bilingual interface supporting Ukrainian (`uk`, primary) and English (`en`), with offline-first Dexie storage and optional Google/Firestore cloud sync.
- Used throughout the day in short tactical sessions (checking scheduled blocks, finishing ready tasks, moving shift schedules) and longer weekly/monthly strategic reviews (balancing life spheres, progressing project dependency graphs, curating wishlists).

## Core Workflows
1. **Day (`День`)**: Review today's week strip and assigned work shifts, drag tasks from the Ready action queue ("На часі") or Routines onto the continuous 24h timeline, inspect and complete tasks/subtasks, or switch quickly to a compact week/month check.
2. **Projects (`Проєкти`)**: Organize folders, projects, sequential or parallel stages, tasks, and subtasks with computed mission dependency states (`available`, `waiting`, `locked`, `done`), project lifecycle modes (`active`, `limited`, `queued`, `frozen`, `completed`), critical path cues, and explicit early-execution confirmation (soft lock).
3. **Month (`Місяць`)**: Navigate a virtualized multi-month calendar grid, manage work shift templates and day assignments, and review upcoming dates and events alongside an always-available inspector on desktop.
4. **Strategy (`Цілі` та `Баланс`)**: Track dated milestones on a chronological timeline, group undated goals by life sphere, assess satisfaction on the interactive 6-sphere Balance Wheel, and adjust focus priorities.
5. **Wishes (`Бажання`)**: Organize nested wish folders, filter by priority, affordability, or season, and convert or fulfill personal wishes without budget bloat.
6. **AI Assistant & Settings**: Plan tasks or summarize schedules with Gemini (preserving structured memory notes), manage Google Sync, inspect JSON/Markdown backups, switch OLED Dark / Monochrome Light / System themes, and reset local storage cleanly.

## Design Direction
- **OLED-First Monochrome Bento**: Default pure `#000000` OLED canvas paired with `#0D0D10` floating panels, `#141418` elevated sheets, `#070709` recessed locked items, `#18181D` interactive controls, 1px hairline borders (`rgba(255, 255, 255, 0.08)` / `0.16`), and crisp soft-white (`#F2F2F5`) active pills and toggles.
- **Mirrored Monochrome Light Mode**: Exact daylight counterpart on `#F4F4F5` canvas, `#FFFFFF` panels, `#EFEFF1` subtle pills, and `#111113` high-contrast solid actions.
- **Responsive Dual Architecture**:
  - **Mobile (`< 900px`)**: Single-column OLED Bento flow, compact top header, expandable bottom sheet drawers (`Ready`, `TaskDetails`, `Upcoming`, `Assistant`, `Settings`), and floating bottom dock (`day`, `month`, `projects`, `strategy`, `wishes`).
  - **Desktop (`>= 900px` / `>= 1280px`)**: Three-column Bento shell inspired by `docs/design-refs/reference-bento.WEBP` — `240px` floating left sidebar (brand + `Ctrl+K` quick jump + primary "+ New Task" CTA + navigation with tabular counters + folders/wishes shortcuts + sync/settings footer), spacious fluid center canvas, and `300px–340px` contextual right inspector rail (no redundant bottom dock or centered dialog wrappers).
- **Typography**: `Onest Variable` for Latin + Cyrillic clarity and tight `tabular-nums` alignment on times, counters, budgets, and timelines.

## Hard Constraints & Non-Goals
- Zero artificial gamification (no XP, streaks, badges, or virtual currencies) and no subjective task energy filters.
- Zero decorative neon gradients, heavy ambient drop shadows in dark mode, fake empty-state illustrations, or nested card-in-card wrappers.
- Strictly UI/UX layer: never alter Dexie database schemas/migrations, domain graph engines, sync/repair logic, JSON backups, or Firestore rules.
