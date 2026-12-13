# Pitfalls

Durable traps that cost time and will bite again. One bullet each, by theme. Remove a bullet when the code no longer has the trap.

## Properties, config and caches

- `HaBetterHistory.willUpdate` re-resolves config only when a name in its local `watch` list changed. A new `@property` that feeds `resolveConfig` must be added to that list, or changing it does nothing.
- Presentation fields of a series (label, color, unit, decimals, group, line mode, width, points) are part of `_chartSourceKey` but must stay out of `sourceSetLoadSignature` (`src/data/history.ts`): the first invalidates the chart cache, the second would trigger a refetch. Parsing semantics (`valueType`) belong in both.
- `DataController.series` is compared by reference: always assign a new array, never `push` or mutate in place.
- Config fields win over the matching properties (`resolveConfig`), and `config.series` (when non-empty) wins over `defaultEntities` / `entities`. A property set next to a `config` that defines the same field is silently ignored.
- `hass` updates arrive constantly: heavy work must depend on the entities that changed. Resolution is throttled to once per second; do not add per-update scans of `hass.entities` / `devices` / `areas` (target resolution is memoized in `src/data/targets.ts` by selection and registry references).
- `resolveConfig` truncates dates to whole seconds; a fetch key built from untruncated dates never matches.

## History loading

- Empty source lists are a valid state (cards may start empty for picker or import flows): `DataController.fetch` sets no error and the chart body stays blank.
- Point time uses `last_updated`, not `last_changed` (`src/data/history.ts`): an attribute-only change leaves `last_changed` stale and live graphs freeze on the old value.
- HA exposes numeric sensors as `unknown` / `unavailable`. `entityStateSource` keeps `number` when `state_class` or a unit exists; configured series need an explicit unit or finite bounds. When the real type appears later, both the component key and the controller key must trigger exactly one reparse; the "promotion" probe must look only at resolved/configured sources or an explicitly numeric series bypasses the hass throttle forever.
- A `null` point value is a gap, and `Number(null)` is `0`: read numeric values through `numericPointValue` (`src/data/history.ts`), never `Number(point.value)`, or a gap draws, scales and marks as zero. An attribute source must skip a lightweight state without attributes (no information), not turn it into a gap. A live gap is merged only when it ends a value, and trimming keeps no leading gap, or every `hass` update creates a new series array.
- Entity state sources use the lightweight request; full-attribute chunks must rebuild only attribute sources, never the already loaded state curve of the same entity.
- Removing a source while its request is in flight does not abort the request; the late result is dropped by the session's per-source state.
- Future-ended ranges get live points only from `hass.states`; updates missed while the page was hidden are not backfilled until the next real fetch. Rolling ranges keep `_rangeStart` / `_rangeEnd` unset on purpose.
- Home Assistant climate attributes do not reliably include a temperature unit; `climateTemperatureUnit` falls back to `hass.config.unit_system.temperature`. Compare temperature units only through `src/data/temperature-units.ts` (`C` equals `°C`): exact string equality splits graphs and disables axis-dot dragging.
- A picker-added `climate.*` source must go through the same expansion as a configured one (`_expandedSelectedSources`), and its temperature attributes must inherit the climate's unit and an existing temperature graph group.
- Purely numeric `group` values are graph-order aliases resolved against the complete non-alias graph list; resolving them in one pass breaks when the target graph comes later in source order.

## Rendering

- Axis labels are HTML spans; SVG `<text>` is stretched by `preserveAspectRatio="none"`.
- Per-series stroke width goes through the `--better-history-line-width` custom property: an SVG `stroke-width` attribute loses to the `.line` CSS rule.
- Rounded nice ticks can fall outside the padded scale; Y ticks are filtered to `scale.min` / `scale.max` before drawing. Padding has a floor of `10^-precision` for tiny spans.
- Climate heating areas must be built per graph with graph-local scales and adaptive height (`buildGraphGroups`), never reused from the global build. They follow `current_temperature`, not the setpoint, and include the `hvac_action` state active before `viewStart`.
- Axis, grid and X labels sit at the numeric plot bottom (`GRAPH_TOP + graphHeight`), not at the SVG bottom: segment rows extend the SVG. Graphs with segment rows must not add `X_AXIS_LABEL_SPACE` twice.
- Zoomed ranges: state, column, segment and overlay ranges must include the state active just before `viewStart`; line mode interpolates edge points; scales include that point too. Otherwise the graph stops short of the edge.
- While loading, stair and column rendering stop at the latest loaded point instead of extending to the range end.
- Reveal animation runs only while `DataController.loading`, only for `changedSourceIds`, which the render consuming them clears. Non-animated clip rects must render at final width in the template, or hover re-renders flash the graph. Clip ids include graph index and source id (several graphs share one shadow root).
- Stacked graphs use the maximum left/right label gutter over all groups (`_graphAxisGutters`); per-graph gutters misalign X ticks.
- Segment borders are one separate `<rect>` per series row, not per segment piece.
- Axis color dots: dragging is valid only for single-unit graphs with at least two numeric series; invalid drops must leave `_scalePreferences` unchanged. Keep the dot slots non-overlapping (negative-margin overlaps select the wrong dot on hover).
- Height measurement is feedback-prone: `_syncChartSurfaceSize` and the `_surfaceHeaderObserver` handler write state that changes the observed sizes. Changing padding, `justify-content` or what counts as "constrained" can produce endless growth in auto-height cards or flicker in fixed panels; test both a fixed-height host and an auto-height one. Keep the chart centered with `safe center`, never `flex-start`.
- The surface header overlays the chart, and the room reserved for it (`--better-history-surface-header-offset`) depends on whether the graphs are fitted to the surface. `_syncSurfaceHeaderOffset` therefore runs on header resizes and again whenever `_syncChartSurfaceSize` finds the surface constrained; running it on header resizes alone leaves the first graph behind the header when more graphs arrive later.
- Tooltip hover requests a host update (`TooltipController`); hover must not rebuild chart data or graph groups (both are cached by data reference).
- HA mobile WebViews do not always honor shadow-DOM `@container` queries: pair a mobile-critical container rule with a viewport `@media` fallback (`src/styles/chart.css.ts`). The host keeps `isolation: isolate` so floating pickers do not paint over HA navigation.
- `.chart-graphs` needs `contain: layout`, otherwise tooltips cause scroll overflow.
- Normalize configured colors through `graphColor`: values such as `light blue` are invalid CSS and the line disappears in some browsers (observed in Safari).

## Pickers and overlays

- `ha-target-picker` can emit `picker-closed` before or after its last `value-changed`. The direct-entity to attribute-browser handoff must be consumed idempotently from both, and started after a short delay (`ATTRIBUTE_HANDOFF_DELAY_MS`) or the closing click dismisses the browser at once.
- A directly picked entity is attribute-browser context only: do not commit it to `_selectedTargets` before the user chooses its state row, or choosing only an attribute also adds the state. Grouped expansions are detected by the removed parent target.
- Picker readiness is tri-state (loading, ready, failed). Rendering the entity-only fallback before `ensureTargetPicker` settles flashes the wrong UI.
- The attribute browser anchors on `.target-picker` (native mode) or `.entity-trigger` (fallback); querying only the latter opens it off-screen. Keep the full-width native picker on its own row, with attribute chips below.
- Outside clicks while an overlay is open are swallowed by capture listeners on `document` for `pointerdown` and `click` (`_handleDocumentPointerDown`, `_handleDocumentClick`): HA's dialog scrim closes on `pointerdown`. Inside checks must walk `event.composedPath()` with `Element.contains`; `event.target` is retargeted to the host. A chip that anchors a popup (source settings, entity actions) counts as inside, or the release click after a long-press closes it.
- Do not close the date picker with a synthetic `Escape` or a forced blur: Escape can dismiss a parent dialog. Back cancels through `cancel-date-picker` on the inner picker (`_closeDatePickerOverlay`, depends on HA's picker markup); Forward uses its public `open()`.
- A date-picker close must be consumed once before the asynchronous `history.back()` (`_datePickerHistoryClosing`), and focus restoration or `value-changed` must never count as open or close. The previous/next arrows change the range without opening an overlay; they are filtered by `localName` in `src/ui/date-picker.ts`.
- History layers merge into the existing `history.state` (parent cards store theirs there) with per-instance ids, and are never pushed while `haDialogOwnsHistory()` is true: HA reacts to `popstate` by closing the dialog or asking about unsaved changes. `<abh-series-picker>` inside a config editor needs `browserHistory = false`.
- Long-press and context-menu handlers on chips keep per-host state in a module-level `WeakMap` (`nativePresses` in `src/ui/entity-picker.ts`) so Lit re-renders do not lose timers; a long-press opens during `pointerdown` and the synthetic `click` on release must not close it.
- Do not preload HA Material list internals through `@kipk/load-ha-components`, and use `size="s"` (not `small`) on `ha-button`.
- Picker search: when `ha-generic-picker` is rendered directly, pass complete items with `search_labels` and `searchKeys`; otherwise search degrades to ordered substring matching.

## Tests and dev page

- `tsconfig.json` includes only `src/` and `vite.config.ts`: `npm run typecheck` does not check `tests/` or `dev/`; vitest transpiles without type errors.
- Tests run in the node environment (no DOM). Browser globals are stubbed per test with `vi.stubGlobal`; unstubbed access (`window`, `document`, `customElements`) fails. Restore globals in `afterEach`.
- The dev page uses mock HA components (`dev/mock-ha-components.ts`); passing there does not prove behavior with the real `ha-target-picker`, `ha-date-range-picker` or dialogs.

## Build and release

- The release workflow runs typecheck and build but not `npm test`; run the tests before tagging.
- The tag must equal `package.json` `version` exactly and match the semver pattern checked in `.github/workflows/release.yml`; a mismatch fails the job before anything is published.
- `lit` is external in the library build: a consumer that bundles a second copy of `lit` breaks the decorators and styles. When linking locally (`npm link`), build this package first and keep the consumer's `package.json` and lockfile unchanged.
