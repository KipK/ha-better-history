# Project facts

## Identity

- npm package `@kipk/ha-better-history` (`package.json` `name`, `version`): a TypeScript library of Lit web components that fetches Home Assistant history and renders interactive SVG history charts. ESM only, one bundle `dist/all.js` plus declarations `dist/all.d.ts`.
- Runs inside a Home Assistant frontend page (dashboard card, dialog, card editor). It needs the HA frontend's custom elements (`ha-icon`, `ha-entity-picker`, `ha-date-range-picker`, `ha-target-picker`, ...) and loads them lazily through `@kipk/load-ha-components` (`src/load-ha-components.ts`).
- Two custom elements: `<ha-better-history>` (`HaBetterHistory`, registered on demand by `defineHaBetterHistory`) and `<abh-series-picker>` (`SeriesPickerElement`, registered as a side effect of importing the package).
- Default branch `master`. Contributions arrive as pull requests; releases are made by the owner (`workflows/release.md`).

## Related repositories

| Repository | Relation |
| --- | --- |
| `a-better-history-card` | Lovelace card; imports this package from npm, registers a private tag |
| `equinox` | Equinox dashboard card; imports this package from npm, registers a private tag |
| `ha-multi-entity-selector`, `load-ha-components` | Sibling helper projects; `@kipk/load-ha-components` is a runtime dependency of this package |

The cards depend on the published version (`^<version>` range in their `package.json`), not on this checkout. During local development they link this folder with `npm link`; a change here reaches users only after a release and a dependency bump in each card (`workflows/release.md`). The contract they rely on is `context/public-api.md`.

## Dependencies

- Runtime: `lit` and `@kipk/load-ha-components` (both `dependencies`; both marked external in `vite.config.ts`, so the consumer's bundler resolves them and must deduplicate `lit`).
- Dev: `typescript`, `vite`, `vitest` (versions in `package.json`; no lint or format tool is configured).
- Node 24 in the release workflow (`.github/workflows/release.yml`).

## Conventions

- TypeScript strict (`tsconfig.json`): `experimentalDecorators` on and `useDefineForClassFields` off (Lit decorators `@property` / `@state`), `noUnusedLocals`, `noUnusedParameters`. Relative imports carry the `.js` extension.
- No framework besides Lit; styles are CSS-in-JS in `src/styles/chart.css.ts`, themed only through HA and `--better-history-*` custom properties.
- All user-visible text goes through `src/localize/localize.ts` (HA frontend keys first, then bundled strings per language, English fallback).
- Private members are prefixed `_`; internal render keys say `scaleGroupKey`, the public field is `group`.
- Source ids: `state:<entity_id>` for an entity state, `attr:<entity_id>:<dot.path>` for an attribute.
- Documentation of the public surface lives in `README.md` (properties, config, events, recipes, CSS variables); keep it in step with `context/public-api.md`.
