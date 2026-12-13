# Public API (contract with the consuming cards)

Consumers: `a-better-history-card` and `equinox` (separate repositories, published-package dependency). They import `defineHaBetterHistory` and types, render the element with a private tag, set `hass` and `config`, listen to events and may call `getRuntimeConfigSnapshot()`. Everything below is a contract: change it compatibly (see Semver) and say in the task report what the consumers must do.

## Package surface (`src/all.ts`, `package.json`)

- Single export condition `"."` (`dist/all.js`, `dist/all.d.ts`); `sideEffects` lists only `dist/all.js`. No subpath exports.
- Values: `HaBetterHistory`, `SeriesPickerElement`, `defineHaBetterHistory(tagName = "ha-better-history")`.
- Types: `BetterHistoryConfig`, `BetterHistoryLineMode`, `BetterHistoryRuntimeConfigSnapshot`, `BetterHistorySnapshotRange`, `SeriesConfig`, `ResolvedConfig`, `ResolvedSeries`, `AttributeUnitMap`, `HistorySource`, `HistorySeries`, `HistoryPoint`, `HistoryValueType`, `HistoryTargetSelection`, `NormalizedHistoryTargetSelection`, `HomeAssistant`, `HassEntity`, `TooltipValue`, `TooltipState`.
- Importing the package registers `<abh-series-picker>` (guarded, once) and nothing else. `<ha-better-history>` exists only after `defineHaBetterHistory`; calling it twice, or with a tag already defined, is a no-op.
- `HistoryPoint.value` is `number | string | boolean | null`; `null` starts a gap (no value from `time` until the next point). A built series never starts with a gap and never holds two in a row. Code that reads `HistorySeries.points` must handle `null` (`Number(null)` is `0`).
- Types reachable from exported types but not exported themselves: `ScalePreference`, `HistorySourceKind`, `HistoryTargetValue`. Consumers can only name them structurally; exporting them is additive.
- `HomeAssistant` / `HassEntity` are minimal structural types (`src/types/ha.ts`), not the HA frontend types: adding a required member would break consumers that pass their own object; only add optional members.

## `<ha-better-history>` properties

Config precedence: a field in `config` wins over the matching individual property, which wins over the default (`resolveConfig`). `config`, `entities`, `startDate`, `endDate`, `hass`, `attributeUnits` are JS-only (`attribute: false`).

| Property (attribute) | Type | Default |
| --- | --- | --- |
| `hass` | `HomeAssistant` | required |
| `config` | `BetterHistoryConfig` | none |
| `entities` | `string[]` | none (shortcut: states of these entities; ignored when `config.series` is non-empty; `config.defaultEntities` wins over it) |
| `attributeUnits` | `AttributeUnitMap` | none |
| `hours` (`hours`) | number | 24 |
| `startDate`, `endDate` | `Date` | end = now, start = end - hours |
| `showDatePicker` (`show-date-picker`), `showEntityPicker` (`show-entity-picker`) | boolean | false |
| `showImportButton` (`show-import-button`) | boolean | false (shown when the property or `config.showImportButton` is true) |
| `showExportButton`, `showTimeRangeSelector`, `showLineModeButtons` (`show-*`) | boolean | true (hidden when the property or the config field is false) |
| `showLegend`, `showTooltip`, `showGrid`, `showScale`, `autoScaleSplit` (`show-*`, `auto-scale-split`) | boolean | true |
| `showControls` (`show-controls`) | boolean | true; hides the picker bar only |
| `toolsOpen` (`tools-open`) | boolean | false; opens the viewer tools panel from outside |
| `width`, `height` | string | `100%`, none |
| `lineMode` (`line-mode`), `lineWidth` (`line-width`) | string | `stair`, `2.5` |
| `backgroundColor` (`background-color`), `graphTitle` (`graph-title`), `titleFontFamily`, `titleFontSize`, `titleColor` (`title-*`) | string | none |
| `language` | string | HA locale |
| `debugPerformance` (`debug-performance`) | boolean | false |

Method: `getRuntimeConfigSnapshot(): BetterHistoryRuntimeConfigSnapshot` (synchronous, detached copies, no points, no fetch). `series` carries the configured series plus picker-added sources and resolved targets; `range` is `{ mode: "relative", hours }` for an unzoomed rolling window, otherwise `{ mode: "absolute", startDate, endDate }` matching the visible chart; `lineMode` is the runtime mode; `importedData` marks imported data. Behavior is pinned by `tests/runtime-config-snapshot.test.ts`.

Config shapes: `BetterHistoryConfig`, `SeriesConfig` (`entity`, `attribute` as string or path array, `forced` default true, `label`, `color`, `unit`, `decimals` 0 to 20, `multiplier`, `group` with deprecated alias `scaleGroup`, `scaleMode` / `scaleMin` / `scaleMax`, `scalePreference`, `lineMode`, `lineWidth`, `showPoints`, `pointRadius`) in `src/types/config.ts`; field meanings in `README.md`. A purely numeric `group` ("1", "2") is a 1-based graph-order alias; any other string is a literal group name.

## Events

All bubble and are composed (`CustomEvent`). Dispatchers are in `src/ha-better-history.ts` unless noted.

| Event | `detail` | When |
| --- | --- | --- |
| `range-changed` | `{ startDate, endDate }` | Date picker changes the loaded range |
| `view-range-changed` | `{ start, end }` | Viewer zoom/pan/reset (no fetch) |
| `series-toggled` | `{ id, hidden }` | Legend item toggled |
| `series-added` | `{ source: HistorySource }` | User added a source (picker, attribute browser) |
| `series-removed` | `{ sourceId }` | User removed a non-forced source |
| `series-reordered` | `{ sourceIds }` | Chips reordered by drag and drop |
| `target-selection-changed` | `{ targets: NormalizedHistoryTargetSelection, entityIds }` | Native target selection changed (one event per change) |
| `data-imported` | `{ start, end, seriesCount }` | A `ha-better-history-series-v1` file was imported |
| `tooltip-changed` | `{ time, values: TooltipValue[] } or null` | Tooltip content changes (`src/controllers/tooltip-controller.ts`) |
| `picker-overlay-changed` | `{ open }` | Date picker, target picker, attribute browser, settings popup or entity action menu opens/closes; cards use it to stop a parent dialog from closing on outside clicks |
| `graph-visibility-changed` | `{ visible }` | A chart body appears or disappears; cards use it to react to an empty chart |

`<abh-series-picker>` (`src/ui/series-picker-element.ts`): properties `hass`, `initialSources: HistorySource[]`, `browserHistory` (attribute `browser-history`, default true; set false inside a host with its own navigation guard, such as a card editor); event `sources-confirmed` with `{ sources: HistorySource[] }`, a deduplicated snapshot of concrete entity-state sources followed by selected attributes, never target objects.

## Other contracts

- Source ids: `state:<entity_id>` and `attr:<entity_id>:<dot.path>`; consumers store and compare them.
- Export/import file: JSON with `format: "ha-better-history-series-v1"`, `exportedAt`, `loadedRange`, `viewRange`, `series[]` of `{ id, entityId, attribute, label, unit, decimals, valueType, lineMode, scalePreference, color, showPoints, pointRadius, points: [{ timestamp, value }] }` (`_exportData`, `_parseImportedSeries`); `value: null` is a gap point. Old files stay importable: every field added later is optional on import.
- CSS custom properties on the host (`--better-history-bg`, `-text-color`, `-muted-color`, `-border-color`, `-accent-color`, `-radius`, `-font-family`, `-title-*`, `-min-height`, `-surface-overflow-y`) are themable surface; listed in `README.md`.
- HA components the element expects in the page: loaded lazily by `src/load-ha-components.ts`; a failed `ha-target-picker` load falls back to the entity-only picker.

## Semver rules

- The package is below 1.0: a caret range `^0.y.z` in a consumer accepts only patch releases. A minor bump (`0.y+1.0`) forces each consumer to edit its range, so use a minor for any breaking or notable change and a patch for fixes and compatible additions.
- Compatible: new optional property, config field or `SeriesConfig` field with a default that keeps current rendering (`multiplier`: finite non-zero factor on numeric values, otherwise ignored); new event; new optional `detail` member; new exported type.
- Breaking: removing or renaming a property, attribute, event, event `detail` member, exported name, source id format or export-file field; widening the type of a member that consumers read (such as `HistoryPoint.value`); changing a default; changing an event's timing so a consumer's handling changes; requiring a new HA component without a fallback; adding a required member to an exported interface.
- Deprecate before removing (`scaleGroup` is kept as an alias with `@deprecated`).
- Every public change: update `README.md`, this file, and the consumers' dependency range note in the task report (`workflows/release.md`).
