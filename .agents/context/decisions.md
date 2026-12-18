# Decisions

Adopted mechanisms and rejected approaches, with the reason. One row each; rewrite a row when the decision changes. Do not re-propose a rejected approach without new evidence.

## Adopted

| Decision | Reason |
| --- | --- |
| One entry (`src/all.ts`), one output (`dist/all.js`), one `exports["."]`; no subpath exports | Consumers import everything from one specifier; types and side effects stay in step |
| The package never registers `<ha-better-history>` on import; consumers call `defineHaBetterHistory(tagName)` (`src/define.ts`) | A card bundles its own copy; a private tag avoids "first registered wins" between cards or local builds. `<abh-series-picker>` is the exception: it registers itself, guarded, in `src/ui/series-picker-element.ts` |
| `lit` and `@kipk/load-ha-components` are external in the library build | The consumer's bundle owns one copy; a second Lit copy breaks decorators and styles |
| Axis labels, legends and tooltips are HTML `<span>` / `<div>`, not SVG `<text>` | The SVG uses `preserveAspectRatio="none"` and would stretch text |
| Fixed SVG frame (`CHART_WIDTH`, `PLOT_LEFT`, `PLOT_RIGHT` in `src/render/chart.ts`); Y-label gutters are CSS grid columns around `.graph-canvas`, sized from estimated label pixel width and shared by all stacked graphs | Tooltip, grid and labels share one coordinate frame; stacked graphs keep X ticks aligned |
| Public field is `group`; `scaleGroup` is a deprecated alias kept for compatibility | Name describes the user intent (same graph), not the internal scale |
| Series that fit one unit share an axis; one unit per Y axis, at most two units per graph, overflow units move to extra graph groups; temperature spellings (`C`, `°C`, `celsius`, ...) are one unit via `src/data/temperature-units.ts` | Mixed units on one axis are misleading; temperature units differ between HA domains |
| `group:temperature` is never auto-split to a secondary axis; the user can drag an axis dot (`scalePreference`) | Climate current/target and temperature sensors must start on one scale |
| Climate entity sources are expanded at fetch/render time into state + `current_temperature` + `temperature` + `hvac_action`; the picker keeps one chip | Same rendering (lines + heating overlay) whether configured or picked |
| `current_temperature` and `temperature` colors are locked (`CLIMATE_ATTR_COLORS`); other series use the unlocked palette; two series in one graph never share a color (`graphColor`) | Stable meaning of climate colors; legible graphs |
| History is fetched in a session with accumulated raw states and coverage (`DataController`, `HistoryDataAccumulator`); adding a source fetches only missing coverage, removing is local | No duplicate HA requests when attributes are added one by one |
| Full-load key = source ids + `valueType` + range; presentation (label, color, unit, decimals, group, line mode) never refetches | Presentation edits must be instant; parsing semantics must reparse |
| History chunks run with concurrency 1, yield to the browser between CPU stages, and progress renders are throttled | Keeps the UI responsive on heavy ranges; the queue is not a CPU optimization |
| Viewer zoom (`_viewStart` / `_viewEnd`) is separate from the loaded range (`_rangeStart` / `_rangeEnd`) and never fetches | Zoom/pan must be free and offline |
| A relative range (`hours`, no explicit dates) rolls: stable fetch key, live points merged from `hass.states`, old points trimmed | No refetch per tick |
| Native `ha-target-picker` is only the "Add target" control (always empty value); selections are local chips (`NormalizedHistoryTargetSelection` in `src/data/targets.ts`) | The HA picker no longer renders compact chips; local chips keep a stable UI and per-chip actions |
| Targets (device/area/floor/label/entity) stay a UI intent; `HistorySource` stays a concrete entity state or attribute | Grouped intent re-expands when registries change without touching history sources |
| Overlay layers (date picker, target picker, attribute browser) use browser history so Back closes them, except when HA owns the dialog history (`haDialogOwnsHistory`) | Back must not leave the page; HA dialogs interpret popstate themselves |
| Consumers read runtime state through `getRuntimeConfigSnapshot()` (detached, no points, no fetch) instead of mirroring events | One source of truth for what is currently configured |
| With a mouse the tooltip sits beside the cursor and the snapped axis line (right, flipping left with hysteresis), never over them; on touch it shows color dots and values only (no labels, same font) and is pinned to the top of the side of the graph that clears the finger; containers too narrow for a side keep above/below | The tooltip must not hide the curves at the inspected instant; same convention as HA, ECharts and Grafana. No placement option: one correct behavior |
| `SeriesConfig.multiplier` scales numeric values where a raw state becomes a point (`valueFromState` in `src/data/history.ts`, shared by fetched and live points) and is part of `sourceSetLoadSignature` only when effective (finite, non-zero, not 1); accumulated raw states and exported points stay as they are, import never rescales | Scales, geometry, tooltip and export see one consistent value; a changed factor must reparse, while series without it keep their signature |
| An absent value (null or missing attribute, `unavailable` / `unknown` state, unparsable value) becomes a gap point, `HistoryPoint.value === null`, made in `valueFromState` (`src/data/history.ts`); every renderer reads ranges and numeric runs that end at it (`numericPointValue`, `withoutLeadingGap`); numeric lines are SVG paths with one subpath per run | One representation carried by the existing points through fetch, live merge, trim, export and import; no parallel gap list or per-series flag. Dropping absent states kept drawing the previous value |
| The picker offers an attribute whose current value is empty (`null` or blank) as a string source (`selectableAttributeSource`, `src/data/history.ts`); `attributeSource` stays typed-only and never reads a blank string as a number | Matches the string fallback of `resolveConfig`; a configured series is promoted to number or boolean once a typed value appears. Typing `""` as `0` moved a series between graphs whenever its value emptied |
| Tooltip decimals are resolved at display time and are not part of load signatures or scale bounds | Registry-only changes refresh without refetching; attributes never inherit state precision |
| Agent memory in two tiers: versioned `.agents/context/` and local `.agents/local/` | Long-term memory stays small and current |

## Rejected

| Approach | Why | Instead |
| --- | --- | --- |
| Auto-registering `<ha-better-history>` on import | Several cards or builds race for one tag | `defineHaBetterHistory(tagName)` |
| Subpath exports (`./define`, `./picker`) | More surface to keep compatible, no gain | Everything from the package root |
| `@media (prefers-color-scheme)` for light/dark | OS preference differs from the HA theme | Use HA CSS variables only |
| A loading overlay on the graphs | Hides data already shown | Spinner in the picker row (`src/ui/entity-picker.ts`); graphs render progressively |
| Preloading `ha-md-list` / `ha-md-list-item` through `@kipk/load-ha-components` | Custom-card consumers cannot load them reliably | Native or local markup |
| Dynamic SVG viewBox / margin expansion for wide labels | Broke tooltip/grid alignment | Fixed frame with CSS grid gutters |
| Mobile one-finger graph panning | Conflicts with touch-drag tooltip inspection and page scroll | Pinch zoom and two-finger pan only (`_graphTouchGesture`); desktop drag pans only when zoomed |
| Rendering selected targets through `ha-target-picker` | Current HA frontends have no chip mode for it | Local chips |
| Auto-splitting temperature series onto two axes by default | Climate and sensors should share one scale | Manual axis-dot drag |
| Treating `last_changed` as the point time | Attribute-only changes (for example `hvac_action`) leave it stale | `last_updated` first (`src/data/history.ts`) |
