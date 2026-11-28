# Testing

## Commands

| Goal | Command |
| --- | --- |
| Install | `npm ci` |
| All tests | `npm test` (`vitest run`) |
| One file | `npx vitest run tests/targets.test.ts` |
| One test by name | `npx vitest run tests/targets.test.ts -t "<name fragment>"` |
| Typecheck (`src/` and `vite.config.ts` only) | `npm run typecheck` |
| Build (bundle + declarations) | `npm run build` |
| Dev page with mock data | `npm run dev` |

Where executable shims are not available (for example a network or Windows mount), run the tool through node: `node node_modules/vitest/vitest.mjs run`, `node node_modules/typescript/bin/tsc --noEmit`, `node node_modules/vite/bin/vite.js build`.

## Layout and environment

- No vitest config file: vitest reads defaults (and `vite.config.ts`). Tests are `tests/<area>.test.ts`, flat, imports with the `.js` extension from `../src/...`.
- The environment is node, not a browser: there is no DOM, `window`, `document` or working `customElements`. Tests either exercise pure modules (`src/data/*`, `src/render/*`) or construct `HaBetterHistory` / `SeriesPickerElement` directly and call private methods through a typed cast, with browser globals stubbed per test (`vi.stubGlobal`, restored in `afterEach` with `vi.unstubAllGlobals`).
- Fixtures are built inline per file (`hassFixture()`, `series()` helpers); there is no shared fixture folder. Use placeholder ids (`sensor.room`, `climate.living_room`), never real entities.
- The dev page (`dev/`) is the visual harness: mock HA components in `dev/mock-ha-components.ts`, synthetic history in `dev/main.ts`, one section per scenario (including a deterministic reload check for unavailable numeric sensors). Add a section when a rendering bug needs a reproducible example.

## What to test

- Every pure function you add or change in `src/data/` or `src/render/`: normal case, empty input, boundary (range edge, zero span, unit mix).
- Cache and key behavior: a presentation-only change must not change `sourceSetLoadSignature`; a parsing change must.
- Public contracts: event names and `detail` shapes, snapshot output (`tests/runtime-config-snapshot.test.ts`), `group` / `scaleGroup` alias handling, source id formats.
- Lifecycle sequences with fakes (browser history entries, picker open/close ordering): `tests/date-picker-lifecycle.test.ts` is the model for stubbing `window.history` and driving handlers.
- A bug fix starts with a failing test that reproduces it when the bug is reachable in the node environment; otherwise add a dev-page scenario and say that the check is manual.
- Layout, touch gestures and anything needing real HA components cannot be covered by vitest: list them as manual checks in the report.

## Running

- Targeted file first, then `npm test` once at the end; the whole suite is small and fast, run it in the foreground. Never run a watch mode (`vitest` without `run`) from an agent session.
- A dev server (`npm run dev`) or any long-lived process runs as a background task of the session; stop it when done and never poll it.
