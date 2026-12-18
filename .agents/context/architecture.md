# Architecture

## Shape

One Lit element (`src/ha-better-history.ts::HaBetterHistory`) orchestrates everything: it resolves configuration, asks `DataController` for history, turns series into chart geometry with pure functions in `src/render/`, and renders SVG plus HTML labels. A second element (`src/ui/series-picker-element.ts::SeriesPickerElement`, tag `abh-series-picker`) is a standalone source picker for card editors. Entry and exports: `src/all.ts`; tag registration: `src/define.ts::defineHaBetterHistory`.

Data direction: `config` / properties -> `resolveConfig` -> `ResolvedConfig.series` (+ picker selections) -> `HistorySource[]` -> `DataController` (fetch, accumulate) -> `HistorySeries[]` -> `_buildRenderSeries` -> `buildChartData` -> `buildGraphGroups` -> template. No module in `src/render/` or `src/data/` touches the DOM, except the small guards noted below.

## Code map

| Path | Role |
| --- | --- |
| `src/all.ts` | Package entry: element classes, `defineHaBetterHistory`, public types |
| `src/define.ts` | Registers `HaBetterHistory` under a chosen tag (idempotent) |
| `src/ha-better-history.ts` | The element: properties, `willUpdate` fetch orchestration, render, legend, controls bar, viewer tools, zoom/pan gestures, axis-dot drag, picker overlays, browser-history layers, import/export, live clock |
| `src/controllers/data-controller.ts` | `DataController`: load sessions, `fetch`, `addSources`, `removeSources`, `updateLivePoints`, `setImportedSeries`, `changedSourceIds` |
| `src/controllers/tooltip-controller.ts` | `TooltipController`: pointer to nearest point, placement, `tooltip-changed` event |
| `src/render/tooltip-placement.ts` | Pure tooltip layout: side choice with flip hysteresis, anchor, vertical centring |
| `src/data/history.ts` | `HistorySource` / `HistorySeries` / `HistoryPoint`, `entityStateSource`, `attributeSource`, `selectableAttributeSource`, `fetchHistory`, `HistoryDataAccumulator`, `sourceSetLoadSignature`, adaptive chunking |
| `src/data/history-queue.ts` | `runHistoryQueue`: batch runner, default concurrency 1 |
| `src/data/resolve-config.ts` | `resolveConfig`: config/properties to `ResolvedConfig`; series ids, climate expansion, scale group keys, temperature-unit normalization |
| `src/data/targets.ts` | Native target selection: normalize, merge, remove, resolve to entity ids from `hass` registries, `targetEntitySources` |
| `src/data/runtime-config-snapshot.ts` | Pure builder of `BetterHistoryRuntimeConfigSnapshot` |
| `src/data/decimal-precision.ts` | Decimals override (0 to `MAX_DECIMALS`), registry `display_precision` default, cached number formatters |
| `src/data/temperature-units.ts`, `src/data/attribute-units.ts` | Unit canonicalization; attribute dot-path to unit lookup (`"temperature"` means the active temperature unit) |
| `src/data/format.ts`, `src/data/value-type.ts` | Value parsing; `HistoryValueType`, `HistorySourceKind` |
| `src/render/chart.ts` | `buildChartData`, `buildGraphGroups`, step/line paths, columns, segments, time ticks, Y labels, coordinates (`xFor`, `yFor`) and frame constants |
| `src/render/scales.ts` | `numericScalesFor`: Y scales per graph, unit-first axis split, nice ticks, padding |
| `src/render/colors.ts` | `PALETTE`, `CLIMATE_ATTR_COLORS`, `paletteColor`, `graphColor` (normalization and per-graph uniqueness) |
| `src/render/downsample.ts` | `displayNumericPoints`: bucket downsampling above `plotWidth * 4` points |
| `src/render/climate-overlay.ts` | `buildClimateHeatingAreas`: heating area from `current_temperature` and `hvac_action` |
| `src/styles/chart.css.ts` | All styles (`chartStyles`), shared by both elements |
| `src/ui/entity-picker.ts` | Template and helpers of the picker row: native target control, local chips, attribute browser, source settings, entity actions |
| `src/ui/date-picker.ts` | Wrapper around `ha-date-range-picker`; separates range changes from open/close lifecycle |
| `src/ui/browser-history.ts` | `haDialogOwnsHistory`: true when `history.state` carries HA dialog markers |
| `src/load-ha-components.ts` | Strict, cached loaders for HA components (`ensureHaComponents`, `ensureDateRangePicker`, `ensureTargetPicker`) |
| `src/localize/localize.ts` | `localize(hass, key)`: HA frontend key first, bundled strings second |
| `src/utils/performance.ts` | Opt-in `[ha-better-history][perf]` logging used when `debugPerformance` is set |
| `src/types/config.ts`, `src/types/ha.ts` | Public config types; minimal structural Home Assistant types |
| `dev/` | Vite dev page with synthetic history and mock HA components (`dev/mock-ha-components.ts`); `dev/connector.ts` is an unused websocket helper to a real instance (`VITE_HA_URL`, `VITE_HA_TOKEN` from a local `.env`); the dev page does not import it |
| `tests/` | Vitest files, node environment (see `workflows/testing.md`) |

## Large files (read in parts, grep first)

`src/ha-better-history.ts` (about 3900 lines), `src/styles/chart.css.ts` (1600), `src/ui/entity-picker.ts` (1200), `src/data/history.ts` (1100), `src/render/chart.ts` (970), `src/controllers/data-controller.ts` (640), `src/ui/series-picker-element.ts` (640). Do not add new feature logic to the element when a pure module in `src/data/` or `src/render/` can own it.

## Loading pipeline

1. `HaBetterHistory.willUpdate` re-resolves config when a watched property changes (the `watch` list in `willUpdate`); `hass`-only updates resolve at most once per second; a future-ended range skips re-resolution unless a numeric value type may be promoted, a rolling range resolves on every update.
2. `_fetchSources` merges resolved series (climates expanded), target-derived states and manual attributes; the effective order is configured, targets, manual; first id wins.
3. The fetch key is `sourceSetLoadSignature` + range (or `rolling` + duration). Same signature and changed range: `DataController.fetch`. Only added ids: `addSources`. Only removed ids: `removeSources` (local, no HTTP). Anything else: `fetch`.
4. `fetchHistory` plans batches from the session's `HistoryDataAccumulator`: entity states use one lightweight request (`minimal_response`, `no_attributes`, `significant_changes_only`); attribute sources use full-state chunks that start at `DEFAULT_ATTRIBUTE_CHUNK_MS` and adapt between `MIN_ATTRIBUTE_CHUNK_MS` and `MAX_ATTRIBUTE_CHUNK_MS`. `runHistoryQueue` runs them; each chunk yields to the browser before parsing.
5. After each chunk, only series of changed entities are rebuilt; the callback reports their source ids and `DataController.changedSourceIds` scopes the reveal animation to them. Progress updates are throttled; completion is deferred by two animation frames.
6. `DataController.series` is replaced by a new array on every change; chart caches compare its reference.
7. Future-ended or rolling ranges: on `hass` updates `updateLivePoints` merges current states (attributes read from `hass.states[...].attributes`) instead of refetching; a 1 s clock advances the visible end.

## Render pipeline

1. `_buildRenderSeries` joins resolved/selected sources with fetched points into `RenderableSeries` (expected series appear before their points so frames and legends are stable while loading).
2. `_chartData` caches `ChartRenderData` by series reference, `_chartSourceKey`, hidden ids, view range, container width, stair-extension flag, `autoScaleSplit`. A new presentation field on a source must enter `_chartSourceKey` or the cache will not invalidate.
3. `buildChartData(all, visible, ...)`: scales from visible series in the view range (plus the point before `viewStart`); lines, columns, segments, heating areas from visible series.
4. `buildGraphGroups(data, maxXTicks, graphHeight)` splits into `GraphGroup`s (one per graph, with legend entries including hidden series); `_graphGroups` caches by data reference, tick count and height. `_graphHeightFor` derives an adaptive height from the measured `.chart-surface`.
5. Template: SVG (grid, data, axes) per graph in `_renderGraphGroup`; Y/X labels, legend, axis color dots and tooltip are HTML.

## Where do I change X

| Change | Go to |
| --- | --- |
| New element property or config field | `src/types/config.ts`, `src/data/resolve-config.ts` (`ResolveConfigOpts`, `resolveConfig`), `@property` plus the `watch` list in `willUpdate`, `getRuntimeConfigSnapshot` if it is configurable at runtime, `README.md`, `context/public-api.md` |
| New per-series option | `SeriesConfig`, `ResolvedSeries`, `seriesFromConfig` and `expandClimateSeries` in `resolve-config.ts`, `RenderableSeries`, `_chartSourceKey`, import/export (`_exportData`, `_parseImportedSeries`), snapshot (`buildRuntimeSnapshotSeries`) |
| New event | dispatch with `bubbles: true, composed: true`; document in `README.md` and `context/public-api.md` |
| Which entities are fetched, chunking, parsing | `src/data/history.ts`, `src/controllers/data-controller.ts` |
| Axis split, ticks, padding | `src/render/scales.ts`, `buildGroupYLabels` in `src/render/chart.ts` |
| Colors | `src/render/colors.ts`; legend/axis dots in the element |
| Graph geometry, paths, columns, segments | `src/render/chart.ts` |
| Climate heating area | `src/render/climate-overlay.ts`, per-graph call in `buildGraphGroups` |
| Tooltip content or placement | `src/controllers/tooltip-controller.ts`, side choice in `src/render/tooltip-placement.ts`; decimals in `src/data/decimal-precision.ts` |
| Picker row, chips, attribute browser, settings popup | `src/ui/entity-picker.ts` (template), handlers in the element and in `series-picker-element.ts` (both implement the same flows) |
| Date picker behavior | `src/ui/date-picker.ts`, `_onDatePickerOpened` / `_onDatePickerClosed` and the browser-history helpers in the element |
| Layout, theming | `src/styles/chart.css.ts` |
| UI text | `src/localize/localize.ts` (every language block) |
| Which HA components get loaded | `src/load-ha-components.ts` |

## Frame constants

SVG viewBox width `CHART_WIDTH` (720) with plot from `PLOT_LEFT` to `PLOT_RIGHT`; vertical layout from `GRAPH_TOP`, `GRAPH_HEIGHT` (base, adaptive in practice), `X_AXIS_LABEL_SPACE`, `SEGMENT_ROW_HEIGHT`, `PLOT_PADDING` (all in `src/render/chart.ts` and `src/render/scales.ts`). Adaptive height is capped by `MAX_GRAPH_HEIGHT_TO_PLOT_WIDTH`, `MAX_GRAPH_HEIGHT_TO_SURFACE` and `MAX_GRAPH_HEIGHT_ABSOLUTE` in the element.

## Build

`vite.config.ts` builds `src/all.ts` as an ES library (`dist/all.js`; `lit`, the `lit/*` subpaths the code imports and `@kipk/load-ha-components` are external); `tsconfig.build.json` emits declarations only into `dist/`. `vite.config.dev.ts` serves `dev/index.html`.
