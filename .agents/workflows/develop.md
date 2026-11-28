# Development rules

## Where code goes

- Pure logic with no DOM (config resolution, source building, target resolution, scales, geometry, formatting, snapshots) lives in `src/data/` or `src/render/` and gets unit tests. `src/ha-better-history.ts` wires them and holds the interaction state; do not grow it with logic that can be a function elsewhere.
- Fetching and accumulating history belongs to `src/controllers/data-controller.ts` and `src/data/history.ts`; the element never calls the HA history API itself.
- Picker markup goes in `src/ui/entity-picker.ts`; both elements (`HaBetterHistory`, `SeriesPickerElement`) implement the same picker flows, so a behavior change in one usually needs the other (check both).
- Styles only in `src/styles/chart.css.ts`, themed with HA variables and the `--better-history-*` fallbacks (`var(--better-history-x, var(--ha-y, fallback))`). Never use `@media (prefers-color-scheme)`.
- A new HA component dependency is added to `src/load-ha-components.ts` with a fallback when it can be missing in a card context.
- User-visible text: `src/localize/localize.ts`, every language block; reuse an HA frontend key when one exists.
- A new public property, config field, event or type follows the checklist in `context/architecture.md` ("Where do I change X") and `context/public-api.md`, then `README.md` in the same change.

## How code is written

- TypeScript strict, ES modules, imports with the `.js` extension, `const` by default. Types on new code; named constants instead of magic numbers; exported functions and classes get a short English doc comment stating intent and constraints.
- Lit conventions: `@property` for public API (`attribute: false` for objects), `@state() private _x` for internal state, `_privateMethod` naming, side effects in `willUpdate`, controllers implementing `ReactiveController`.
- Simple and readable: small functions, early returns, no clever one-liners. Comments explain why. No swallowed errors (a deliberate `catch` states why and what remains), no test-only branches, no timers or sleeps to hide a race, no duplicated blocks.
- Change state immutably where a cache compares references (`DataController.series`, selections).
- Remove what the change made obsolete (dead code, unused styles, strings, tests of removed behavior).

## Performance and lifecycle

- No heavy work on every `hass` update: extend the existing throttle and keys instead of adding scans; cache by reference or key like `_chartData` and `_graphGroups`.
- History fetches stay bounded: concurrent load sessions are cancelled, additions reuse accumulated coverage, chunks yield to the browser. Do not raise queue concurrency to speed up a render problem; measure first with `debugPerformance` (`[ha-better-history][perf]` logs).
- Everything registered in `connectedCallback` or on demand is released in `disconnectedCallback`: document and window listeners, `ResizeObserver`s, timers, the live clock, pending batch timers.
- Rendering stays progressive: no loading overlay over existing data, no full redraw animation after loading ends.
- Document-level listeners (outside click, popstate) must be cheap and must early-return when no overlay is open.

## Compatibility and docs

- Public surface changes follow the semver rules of `context/public-api.md`; do not rename or remove without a deprecation path.
- Documentation (`README.md`) describes the current state only, in the style of the existing sections.
- No plan, issue, review or person references and no machine paths in code, comments, docs or tests.

## Before handing over

1. `npm run typecheck` (covers `src/` only) and the targeted tests, then `npm test` when the change is not local (`testing.md`).
2. `npm run build` when exports, types, `vite.config.ts` or `package.json` changed, to confirm `dist/all.js` and declarations; do not commit `dist/`.
3. For UI changes, check the dev page (`npm run dev`) in a narrow and a wide viewport, a fixed-height host and an auto-height host, light and dark theme where relevant. Say what could not be verified against a real Home Assistant.
4. Re-read the diff (`git --no-pager diff`); `package.json` and `package-lock.json` unchanged unless the task is about dependencies.
5. Update `README.md` and the memory (`memory-maintenance.md`); give a brief English commit message.
