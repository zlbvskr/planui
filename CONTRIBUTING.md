# Contributing to PlanUI

Bug reports, feature ideas, documentation, and code changes are welcome. Start with the [open issues](https://github.com/zlbvskr/planui/issues) to see what is already being discussed. [Інструкція українською](README.uk.md).

## Report a problem

[Open an issue](https://github.com/zlbvskr/planui/issues/new/choose) with the steps to reproduce the problem, the expected behavior, and what happened. Include your browser, operating system, and whether you used a browser tab or the installed PWA. If it involves importing data, use a minimal example with fictional records. A PlanUI backup can contain your personal plans.

## Submit a change

1. Fork and clone the repository, then follow the [local setup](README.md#development-and-self-hosting).
2. Create a branch and make a focused change. For UI text, update both dictionaries in [`src/i18n`](src/i18n).
3. Run `npm run build` to check types and make a production bundle. Exercise the affected flow in the browser. If you changed storage, backup, or service worker code, use `npm run preview` to check the relevant behavior with sample data.
4. Open a pull request against `main`. Describe what changed and how you verified it. Include screenshots for visible changes.

## Find your way around

| Path | Purpose |
| --- | --- |
| [`src/App.tsx`](src/App.tsx) | App shell and navigation |
| [`src/timeline`](src/timeline), [`src/ready`](src/ready), [`src/month`](src/month) | Daily planning, unscheduled tasks, and the monthly calendar |
| [`src/domain`](src/domain), [`src/data`](src/data), [`src/backup`](src/backup) | Domain rules, IndexedDB, and JSON backups |
| [`src/i18n`](src/i18n), [`src/ds`](src/ds), [`src/pwa`](src/pwa) | Translations, shared UI, and service worker integration |
