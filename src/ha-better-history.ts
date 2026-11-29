import { LitElement, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { DataController } from "./controllers/data-controller.js";
import { TooltipController, type SyncedSeries } from "./controllers/tooltip-controller.js";
import {
  DEFAULT_POINT_RADIUS,
  normalizePointRadius,
  resolveConfig,
  resolvedSeriesToSource
} from "./data/resolve-config.js";
import { localize } from "./localize/localize.js";
import {
  buildChartData,
  buildGraphGroups,
  CHART_WIDTH,
  PLOT_LEFT,
  PLOT_RIGHT,
  PLOT_TOP,
  PLOT_WIDTH,
  SEGMENT_ROW_HEIGHT,
  X_AXIS_LABEL_SPACE,
  type ChartRenderData,
  type GraphGroup,
  type NumericLineRenderData,
  type RenderableSeries
} from "./render/chart.js";
import { GRAPH_TOP, GRAPH_HEIGHT } from "./render/scales.js";
import { paletteColor, CLIMATE_ATTR_COLORS } from "./render/colors.js";
import { chartStyles } from "./styles/chart.css.js";
import type { AttributeUnitMap, BetterHistoryConfig, BetterHistoryLineMode, ResolvedConfig, ResolvedSeries } from "./types/config.js";
import {
  attributeSource,
  entityStateSource,
  sourceSetLoadSignature,
  type HistorySeries,
  type HistorySource
} from "./data/history.js";
import { isAttributeTemperatureUnit, unitForAttributePath } from "./data/attribute-units.js";
import { canonicalUnitKey, isSameTemperatureUnit, isTemperatureUnit } from "./data/temperature-units.js";
import type { HassEntity, HomeAssistant } from "./types/ha.js";
import { preloadDatePicker, renderDatePicker, datePickerAvailable } from "./ui/date-picker.js";
import { haDialogOwnsHistory } from "./ui/browser-history.js";
import {
  preloadEntityPickerComponents,
  entityPickerAvailable,
  entityPickerItems,
  filterEntityPickerItems,
  renderEntityPicker
} from "./ui/entity-picker.js";
import { ensureHaComponents } from "./load-ha-components.js";
import { ensureTargetPicker } from "./load-ha-components.js";
import {
  explicitTargetEntityIds,
  groupedTargetWasRemoved,
  normalizeTargetSelection,
  resolveTargetEntityIds,
  targetEntitySources,
  type HistoryTargetSelection,
  type NormalizedHistoryTargetSelection,
} from "./data/targets.js";
import { logPerformance, performanceNow } from "./utils/performance.js";
import { buildRuntimeConfigSnapshot } from "./data/runtime-config-snapshot.js";
import { normalizeDecimals, numberFormatLanguage, parseDecimals, resolveDecimals } from "./data/decimal-precision.js";
import type { BetterHistoryRuntimeConfigSnapshot } from "./types/config.js";

const SOURCE_ADD_BATCH_MS = 60;
const LIVE_NOW_UPDATE_MS = 1000;
const MIN_VIEW_RANGE_GAP_PX = 24;
const MIN_TOUCH_VIEW_RANGE_GAP_PX = 28;
const MIN_VIEW_RANGE_FALLBACK_TRACK_PX = 720;
const RANGE_SLIDER_STEPS = 1000;
const RANGE_THUMB_OUTER_HIT_PX = 18;
const RANGE_TOUCH_THUMB_HIT_PX = 44;
const RANGE_THUMB_WIDTH_PX = 12;
const RANGE_TOUCH_THUMB_WIDTH_PX = 14;
const GRAPH_WHEEL_ZOOM_SENSITIVITY = 0.0025;
const GRAPH_TRACKPAD_PINCH_ZOOM_SENSITIVITY = 0.012;
const GRAPH_TRACKPAD_PINCH_DELTA_MAX_PX = 48;
const GRAPH_TRACKPAD_PINCH_MIN_FACTOR = 0.5;
const GRAPH_TRACKPAD_PINCH_MAX_FACTOR = 2;
const GRAPH_MOUSE_PAN_THRESHOLD_PX = 6;
const GRAPH_TOUCH_GESTURE_THRESHOLD_PX = 10;
const GRAPH_TOUCH_PINCH_MIN_DISTANCE_PX = 24;
const GRAPH_TOUCH_PINCH_DELTA_SENSITIVITY = 5;
const GRAPH_TOUCH_PINCH_MIN_FACTOR = 0.1;
const GRAPH_TOUCH_PINCH_MAX_FACTOR = 10;
const GRAPH_TOUCH_VERTICAL_BIAS = 1.15;
const MIN_GRAPH_HEIGHT = 48;
const MAX_GRAPH_HEIGHT_TO_PLOT_WIDTH = 0.34;
const MAX_GRAPH_HEIGHT_TO_SURFACE = 0.72;
const MAX_GRAPH_HEIGHT_ABSOLUTE = 720;
const CHART_SURFACE_SIZE_TOLERANCE = 2;
const AXIS_TOUCH_PREVIEW_OFFSET_Y = 46;
const AXIS_TOUCH_DROP_X_PADDING = 22;
const CLIMATE_LINE_ATTRIBUTES = ["current_temperature", "temperature", "hvac_action"];
const CLIMATE_TEMPERATURE_ATTRIBUTES = new Set(["current_temperature", "temperature"]);
const AXIS_LABEL_GAP_PX = 5;
const BROWSER_HISTORY_STATE_KEY = "haBetterHistory";
const ATTRIBUTE_HANDOFF_DELAY_MS = 50;

type BrowserHistoryLayer = "date-picker" | "target-picker" | "attribute-picker";

interface BrowserHistoryEntry {
  instanceId: string;
  layer: BrowserHistoryLayer;
}

interface ViewportRectSnapshot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface GraphAxisGutters {
  left: string;
  right: string;
}

function axisLabelWidthPx(value: string): number {
  let width = 0;

  for (const char of value) {
    if (char >= "0" && char <= "9") width += 6.2;
    else if (char === "." || char === ",") width += 3.2;
    else if (char === "-") width += 4;
    else width += 6.2;
  }

  return Math.ceil(width);
}

function axisGutterWidthPx(labels: Array<{ value: string }>, markerCount = 0): number {
  const width = Math.max(0, ...labels.map((label) => axisLabelWidthPx(label.value)));
  const markerWidth = markerCount > 0 ? markerCount * 10 : 0;
  const gutterWidth = Math.max(width, markerWidth);

  return gutterWidth > 0 ? gutterWidth + AXIS_LABEL_GAP_PX : 0;
}

function axisUnitKey(unit: string | undefined): string {
  return canonicalUnitKey(unit);
}

function scaleGroupIndex(scaleGroup: string | undefined): number | undefined {
  const value = scaleGroup?.trim();
  if (!value || !/^\d+$/.test(value)) return undefined;

  const index = Number(value);

  return Number.isSafeInteger(index) && index > 0 ? index : undefined;
}

/** Presentation overrides of an entity added as a target; unset fields keep the entity's own values. */
type TargetSettings = Pick<HistorySource, "decimals" | "unit" | "group">;

function sourceGroup(source: HistorySource): string | undefined {
  return source.group ?? source.scaleGroup;
}

function isRenderableClimateTemperatureSeries(series: RenderableSeries): boolean {
  return series.id.startsWith("attr:climate.")
    && (series.id.endsWith(":current_temperature") || series.id.endsWith(":temperature"));
}

function resolvedTemperatureUnitForRender(series: RenderableSeries[]): string | undefined {
  return series.find((s) => s.scaleGroupKey === "group:temperature" && s.unit && isTemperatureUnit(s.unit))?.unit
    ?? series.find((s) => s.unit && isTemperatureUnit(s.unit))?.unit;
}

function normalizeRenderableTemperatureUnitSeries(series: RenderableSeries[]): RenderableSeries[] {
  const tempUnit = resolvedTemperatureUnitForRender(series);
  if (!tempUnit) return series;

  return series.map((s) => {
    const unit = isSameTemperatureUnit(s.unit, tempUnit) || (s.unit === undefined && isRenderableClimateTemperatureSeries(s))
      ? tempUnit
      : s.unit;

    return unit !== s.unit ? { ...s, unit } : s;
  });
}

interface ChartRenderCache {
  seriesRef: HistorySeries[];
  sourceKey: string;
  hiddenKey: string;
  startTime: number;
  endTime: number;
  extendStairToEnd: boolean;
  autoScaleSplit: boolean;
  containerWidth: number;
  data: ChartRenderData;
}

interface GraphGroupRenderCache {
  dataRef: ChartRenderData;
  maxXTicks: number;
  graphHeight: number;
  groups: GraphGroup[];
}

interface ImportedSeriesMeta {
  color?: string;
  lineMode?: BetterHistoryLineMode;
  scalePreference?: "auto" | "primary" | "secondary";
  showPoints: boolean;
  pointRadius: number;
}

interface BetterHistorySeriesExportV1 {
  format: "ha-better-history-series-v1";
  loadedRange?: {
    start?: string;
    end?: string;
  };
  viewRange?: {
    start?: string;
    end?: string;
  };
  series?: unknown[];
}

interface GraphPointerState {
  x: number;
  y: number;
}

interface GraphMouseDrag {
  pointerId: number;
  startX: number;
  startY: number;
  startViewStart: number;
  startViewEnd: number;
  width: number;
  active: boolean;
  target: HTMLElement;
}

interface GraphTouchGesture {
  mode: "pending" | "pinch" | "scroll";
  startCenterX: number;
  startCenterY: number;
  startDistanceX: number;
  startDistanceY: number;
  startViewStart: number;
  startViewEnd: number;
  width: number;
  anchorPercent: number;
  target: HTMLElement;
}

export class HaBetterHistory extends LitElement {
  static styles = chartStyles;

  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _targetSettings: Record<string, TargetSettings> = {};
  @property({ attribute: false }) config?: BetterHistoryConfig;
  @property({ attribute: false }) entities?: string[];
  @property({ attribute: false }) attributeUnits?: AttributeUnitMap;
  @property({ type: Number }) hours = 24;
  @property({ attribute: false }) startDate?: Date;
  @property({ attribute: false }) endDate?: Date;
  @property({ type: Boolean, attribute: "show-date-picker" }) showDatePicker = false;
  @property({ type: Boolean, attribute: "show-entity-picker" }) showEntityPicker = false;
  @property({ type: Boolean, attribute: "show-import-button" }) showImportButton = false;
  @property({ type: Boolean, attribute: "show-export-button" }) showExportButton = true;
  @property({ type: Boolean, attribute: "show-time-range-selector" }) showTimeRangeSelector = true;
  @property({ type: Boolean, attribute: "show-line-mode-buttons" }) showLineModeButtons = true;
  @property({ type: Boolean, attribute: "show-legend" }) showLegend = true;
  @property({ type: Boolean, attribute: "show-tooltip" }) showTooltip = true;
  @property({ type: Boolean, attribute: "show-grid" }) showGrid = true;
  @property({ type: Boolean, attribute: "show-scale" }) showScale = true;
  @property({ type: Boolean, attribute: "auto-scale-split" }) autoScaleSplit = true;
  @property({ type: Boolean, attribute: "show-controls" }) showControls = true;
  @property() width?: string;
  @property() height?: string;
  @property({ attribute: "line-mode" }) lineMode?: BetterHistoryLineMode;
  @property({ attribute: "line-width" }) lineWidth?: string;
  @property({ attribute: "background-color" }) backgroundColor?: string;
  @property({ attribute: "graph-title" }) graphTitle?: string;
  @property({ attribute: "title-font-family" }) titleFontFamily?: string;
  @property({ attribute: "title-font-size" }) titleFontSize?: string;
  @property({ attribute: "title-color" }) titleColor?: string;
  @property() language?: string;
  @property({ type: Boolean, attribute: "debug-performance" }) debugPerformance = false;
  @property({ type: Boolean, attribute: "tools-open" }) toolsOpen = false;

  @state() private _resolved?: ResolvedConfig;
  @state() private _hiddenSeriesIds: string[] = [];
  @state() private _rangeStart?: Date;
  @state() private _rangeEnd?: Date;
  @state() private _viewStart?: Date;
  @state() private _viewEnd?: Date;
  @state() private _liveNow = Date.now();
  @state() private _datePickerReady = false;
  @state() private _entityComponentsReady = false;
  @state() private _targetPickerReady = false;
  @state() private _targetPickerLoadComplete = false;
  @state() private _runtimeLineMode?: BetterHistoryLineMode;

  @state() private _attributeMenuOpen = false;
  @state() private _attributeSearch = "";
  @state() private _selectedEntityId?: string;
  @state() private _path: string[] = [];
  @state() private _selectedSources: HistorySource[] = [];
  @state() private _selectedTargets: NormalizedHistoryTargetSelection = {};
  @state() private _removedConfigSourceIds: string[] = [];
  @state() private _scalePreferences: Record<string, "auto" | "primary" | "secondary"> = {};
  @state() private _customEntityIds: string[] = [];
  @state() private _entityPickerOpen = false;
  @state() private _datePickerOpen = false;
  @state() private _draggingSourceId?: string;
  @state() private _draggingAxisSeriesId?: string;
  @state() private _axisDropTarget?: "left" | "right";
  @state() private _sourceSettingsSourceId?: string;
  @state() private _entityActionsEntityId?: string;
  @state() private _pendingAddedSources: HistorySource[] = [];

  private readonly _data = new DataController(this);
  private readonly _tooltip = new TooltipController(this);
  private readonly _browserHistoryInstanceId = `hbh-${Math.random().toString(36).slice(2)}`;
  private _chartRenderCache?: ChartRenderCache;
  private _graphGroupRenderCache?: GraphGroupRenderCache;
  private _prevClipX = new Map<string, number>();
  private _prevStartTime = 0;
  private _prevEndTime = 0;
  private _prevContainerWidth = 0;
  private _wasLoading = false;
  private _suppressLineAnimation = false;
  private _suppressLiveRangeAnimation = false;
  private _sourceAddBatchTimer?: ReturnType<typeof setTimeout>;
  private _liveNowTimer?: ReturnType<typeof setInterval>;
  private _dragStartSourceIds?: string[];
  private _dragDropCommitted = false;
  private _entityActionsAnchorRect?: ViewportRectSnapshot;
  private _lastPickerOverlayOpen = false;
  private _lastPointerDownInside = false;
  private _syncingBrowserHistory = false;
  private _datePickerHistoryClosing = false;
  private _selectingEntityForAttributeMenu = false;
  private _pendingAttributeEntityId?: string;
  private _pendingAttributeOpenTimer?: ReturnType<typeof setTimeout>;
  private _importedSeriesMeta = new Map<string, ImportedSeriesMeta>();
  private _importedSources: HistorySource[] = [];
  private _lastGraphVisible?: boolean;
  private _pendingGraphVisible?: boolean;
  @state() private _importedDataActive = false;

  @state() private _containerWidth = 0;
  @state() private _chartSurfaceHeight = 0;
  @state() private _chartSurfaceConstrained = false;
  private _resizeObserver?: ResizeObserver;
  private _observedChartSurface?: Element;
  private _surfaceHeaderObserver?: ResizeObserver;
  private _observedSurfaceHeader?: Element;
  private _surfaceHeaderContentHeight = 0;
  private _lastContentHeight = 0;
  private _measuredGraphLayout?: { graphCount: number; graphHeight: number; overheadHeight: number };
  private _graphMouseDrag?: GraphMouseDrag;
  private _graphTouchPointers = new Map<number, GraphPointerState>();
  private _graphTouchGesture?: GraphTouchGesture;

  getRuntimeConfigSnapshot(): BetterHistoryRuntimeConfigSnapshot {
    return buildRuntimeConfigSnapshot({
      config: this.config,
      entities: this.entities,
      targetSources: this._targetSources(),
      selectedSources: this._selectedSources,
      pendingSources: this._pendingAddedSources,
      removedConfigSourceIds: this._removedConfigSourceIds,
      scalePreferences: this._scalePreferences,
      rollingRelativeRange: this._usesRollingRelativeRange(),
      viewRangeZoomed: this._isViewRangeZoomed(),
      hours: this.config?.hours ?? this.hours ?? 24,
      viewRange: this._effectiveViewRange(),
      loadedRange: this._effectiveDateRange(),
      runtimeLineMode: this._runtimeLineMode,
      lineMode: this.lineMode,
      importedData: this._importedDataActive,
    });
  }

  connectedCallback(): void {
    super.connectedCallback();
    void ensureHaComponents().catch(() => undefined);
    document.addEventListener("pointerdown", this._handleDocumentPointerDown, true);
    document.addEventListener("click", this._handleDocumentClick, true);
    window.addEventListener("popstate", this._handleBrowserPopState);
    this._resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === this) {
          const width = Math.round(entry.contentRect.width);
          if (width !== this._containerWidth) {
            this._containerWidth = width;
          }
        } else if (entry.target === this._observedChartSurface) {
          this._syncChartSurfaceSize(entry.contentRect.height);
        }
      }
    });
    this._resizeObserver.observe(this);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("pointerdown", this._handleDocumentPointerDown, true);
    document.removeEventListener("click", this._handleDocumentClick, true);
    window.removeEventListener("popstate", this._handleBrowserPopState);
    this._datePickerHistoryClosing = false;
    this._resizeObserver?.disconnect();
    this._resizeObserver = undefined;
    this._surfaceHeaderObserver?.disconnect();
    this._surfaceHeaderObserver = undefined;
    this._resetGraphGestureState();
    if (this._sourceAddBatchTimer !== undefined) {
      clearTimeout(this._sourceAddBatchTimer);
      this._sourceAddBatchTimer = undefined;
    }
    if (this._pendingAttributeOpenTimer !== undefined) {
      clearTimeout(this._pendingAttributeOpenTimer);
      this._pendingAttributeOpenTimer = undefined;
    }
    this._closeEntityActions();
    this._stopLiveClock();
  }

  private _maxXTicks(): number {
    if (this._containerWidth <= 0) return 12;
    const widthBased = Math.max(3, Math.floor(this._containerWidth * PLOT_WIDTH / (CHART_WIDTH * 50)));
    if (this._chartSurfaceHeight > 0 && this._chartSurfaceHeight < 120) {
      return Math.max(3, Math.min(widthBased, Math.floor(this._chartSurfaceHeight / 24)));
    }
    return widthBased;
  }

  private _observeChartSurface(): void {
    const surface = this.renderRoot.querySelector(".chart-surface");
    if (surface === this._observedChartSurface) return;

    if (this._observedChartSurface) {
      this._resizeObserver?.unobserve(this._observedChartSurface);
    }

    this._observedChartSurface = surface ?? undefined;

    if (surface) {
      this._resizeObserver?.observe(surface);
      this._syncChartSurfaceSize(surface.getBoundingClientRect().height);
    } else if (this._chartSurfaceHeight !== 0) {
      this._chartSurfaceHeight = 0;
      this._chartSurfaceConstrained = false;
    }
  }

  private _syncChartSurfaceSize(rawHeight: number): void {
    const height = Math.round(rawHeight);
    const surface = this._observedChartSurface;
    const graphs = surface?.querySelector<HTMLElement>(".chart-graphs");
    const contentHeight = graphs ? Math.round(graphs.offsetHeight) : 0;
    this._measureGraphLayout(graphs ?? undefined, contentHeight);

    if (this._lastContentHeight > 0 && contentHeight > 0 && contentHeight === this._lastContentHeight
      && Math.abs(height - this._chartSurfaceHeight) > CHART_SURFACE_SIZE_TOLERANCE) {
      return;
    }
    this._lastContentHeight = contentHeight;

    const contentDiffersFromSurface =
      contentHeight < height - CHART_SURFACE_SIZE_TOLERANCE ||
      height < contentHeight - CHART_SURFACE_SIZE_TOLERANCE;
    const surfaceShrank = height < this._chartSurfaceHeight - CHART_SURFACE_SIZE_TOLERANCE;
    const adaptiveGraphHeight = this._graphGroupRenderCache?.graphHeight ?? GRAPH_HEIGHT;
    const keepAdaptiveConstraint = this._chartSurfaceConstrained && adaptiveGraphHeight !== GRAPH_HEIGHT;
    const constrained = contentDiffersFromSurface || surfaceShrank || keepAdaptiveConstraint;

    if (constrained) {
      if (this._chartSurfaceHeight !== height) this._chartSurfaceHeight = height;
      if (!this._chartSurfaceConstrained) this._chartSurfaceConstrained = true;
      // The header overlays the chart: once the graphs are fitted to the surface, the room reserved
      // for it must be re-evaluated, or the first graph stays hidden behind it.
      this._syncSurfaceHeaderOffset(this._surfaceHeaderContentHeight);
      return;
    }

    if (this._chartSurfaceHeight !== 0) this._chartSurfaceHeight = 0;
    if (this._chartSurfaceConstrained) this._chartSurfaceConstrained = false;
  }

  private _observeSurfaceHeader(): void {
    const header = this.renderRoot.querySelector(".surface-header");

    if (header !== this._observedSurfaceHeader) {
      if (this._surfaceHeaderObserver && this._observedSurfaceHeader) {
        this._surfaceHeaderObserver.unobserve(this._observedSurfaceHeader);
      }

      if (this._observedSurfaceHeader && !header) {
        this._surfaceHeaderContentHeight = 0;
        this._syncSurfaceHeaderOffset(0);
      }

      this._observedSurfaceHeader = header ?? undefined;

      if (header) {
        if (!this._surfaceHeaderObserver) {
          this._surfaceHeaderObserver = new ResizeObserver((entries) => {
            for (const entry of entries) {
              this._surfaceHeaderContentHeight = entry.contentRect.height;
              this._syncSurfaceHeaderOffset(entry.contentRect.height);
            }
          });
        }
        this._surfaceHeaderObserver.observe(header);
      }
    }
  }

  private _measureGraphLayout(graphs: HTMLElement | undefined, contentHeight: number): void {
    if (!graphs || contentHeight <= 0) return;

    const graphCount = graphs.querySelectorAll(".graph-section").length;
    const graphHeight = this._graphGroupRenderCache?.graphHeight;
    if (graphCount <= 0 || graphHeight === undefined) return;

    const overheadHeight = Math.max(0, contentHeight - graphCount * graphHeight);
    this._measuredGraphLayout = { graphCount, graphHeight, overheadHeight };
  }

  private _syncSurfaceHeaderOffset(headerHeight: number): void {
    const surface = this.renderRoot.querySelector(".chart-surface") as HTMLElement | null;
    if (!surface) return;

    if (headerHeight <= 0) {
      if (surface.style.getPropertyValue("--better-history-surface-header-offset")) {
        surface.style.removeProperty("--better-history-surface-header-offset");
      }
      return;
    }

    const graphs = surface.querySelector<HTMLElement>(".chart-graphs");
    const surfaceHeight = Math.round(surface.getBoundingClientRect().height);
    const contentHeight = graphs ? Math.round(graphs.offsetHeight) : 0;
    const minGap = 10;

    const contentOverflows = contentHeight > surfaceHeight - CHART_SURFACE_SIZE_TOLERANCE;
    const emptySpaceAbove = Math.max(0, (surfaceHeight - contentHeight) / 2);
    const overlap = headerHeight + minGap - emptySpaceAbove;
    const currentOffset = surface.style.getPropertyValue("--better-history-surface-header-offset");
    const hasOffset = currentOffset !== "";
    const useStableHeaderOffset = this._chartSurfaceConstrained || contentOverflows;

    if (useStableHeaderOffset) {
      const offsetPx = Math.ceil(headerHeight + minGap);
      if (currentOffset === `${offsetPx}px`) return;

      this._lastContentHeight = graphs ? Math.round(graphs.offsetHeight) : 0;
      surface.style.setProperty("--better-history-surface-header-offset", `${offsetPx}px`);
      return;
    }

    if (overlap <= 0) {
      if (!hasOffset) return;
      if (overlap > -CHART_SURFACE_SIZE_TOLERANCE) return;
      this._lastContentHeight = graphs ? Math.round(graphs.offsetHeight) : 0;
      surface.style.removeProperty("--better-history-surface-header-offset");
      return;
    }

    const offsetPx = Math.ceil(2 * overlap);
    if (currentOffset === `${offsetPx}px`) return;

    this._lastContentHeight = graphs ? Math.round(graphs.offsetHeight) : 0;
    surface.style.setProperty("--better-history-surface-header-offset", `${offsetPx}px`);
  }

  private _effectiveStartDate(): Date {
    if (this._usesRollingRelativeRange()) {
      return new Date(Date.now() - this._relativeRangeMs());
    }

    return this._rangeStart ?? this.startDate ?? this.config?.startDate ?? new Date(Date.now() - this._relativeRangeMs());
  }

  private _effectiveEndDate(): Date {
    if (this._usesRollingRelativeRange()) {
      return new Date();
    }

    const requestedEnd = this._requestedEndDate();
    const liveNow = this._liveNow || Date.now();

    return requestedEnd.getTime() > liveNow ? new Date(liveNow) : requestedEnd;
  }

  private _requestedEndDate(): Date {
    return this._rangeEnd ?? this.endDate ?? this.config?.endDate ?? new Date();
  }

  private _rangeExtendsFuture(): boolean {
    return this._requestedEndDate().getTime() > Date.now();
  }

  private _relativeRangeMs(): number {
    return (this.config?.hours ?? this.hours ?? 24) * 3600000;
  }

  private _usesRollingRelativeRange(): boolean {
    return !this._importedDataActive
      && !this._rangeStart
      && !this._rangeEnd
      && !this.startDate
      && !this.endDate
      && !this.config?.startDate
      && !this.config?.endDate;
  }

  private _effectiveDateRange(): { start: Date; end: Date } {
    if (this._usesRollingRelativeRange()) {
      const end = new Date();
      return { start: new Date(end.getTime() - this._relativeRangeMs()), end };
    }

    return { start: this._effectiveStartDate(), end: this._effectiveEndDate() };
  }

  private _syncLiveClock(): void {
    if (!this._rangeExtendsFuture()) {
      this._stopLiveClock();
      return;
    }

    if (this._liveNowTimer !== undefined) return;

    const now = Date.now();
    if (this._viewEnd) {
      this._viewEnd = new Date(now);
    }
    this._liveNow = now;
    this._liveNowTimer = setInterval(() => {
      if (!this._rangeExtendsFuture()) {
        this._stopLiveClock();
        return;
      }

      const previousLiveEnd = this._effectiveEndDate().getTime();
      const pinnedToLiveEnd = !this._viewEnd || Math.abs(this._viewEnd.getTime() - previousLiveEnd) <= LIVE_NOW_UPDATE_MS * 2;
      const nextNow = Date.now();

      this._liveNow = nextNow;
      if (pinnedToLiveEnd) {
        this._viewEnd = new Date(nextNow);
      }
    }, LIVE_NOW_UPDATE_MS);
  }

  private _stopLiveClock(): void {
    if (this._liveNowTimer === undefined) return;

    clearInterval(this._liveNowTimer);
    this._liveNowTimer = undefined;
  }

  private _browserHistoryEntry(state = window.history.state): BrowserHistoryEntry | undefined {
    const entry = typeof state === "object" && state !== null
      ? (state as Record<string, unknown>)[BROWSER_HISTORY_STATE_KEY]
      : undefined;

    if (typeof entry !== "object" || entry === null) return undefined;

    const record = entry as Partial<BrowserHistoryEntry>;
    if (record.instanceId !== this._browserHistoryInstanceId) return undefined;
    if (record.layer !== "date-picker" && record.layer !== "target-picker" && record.layer !== "attribute-picker") {
      return undefined;
    }

    return { instanceId: record.instanceId, layer: record.layer };
  }

  private _browserHistoryState(layer: BrowserHistoryLayer): Record<string, unknown> {
    const current = typeof window.history.state === "object" && window.history.state !== null
      ? window.history.state as Record<string, unknown>
      : {};

    return {
      ...current,
      [BROWSER_HISTORY_STATE_KEY]: {
        instanceId: this._browserHistoryInstanceId,
        layer
      }
    };
  }

  private _pushBrowserHistoryLayer(layer: BrowserHistoryLayer): void {
    if (this._syncingBrowserHistory) return;
    if (this._browserHistoryEntry()?.layer === layer) return;
    if (haDialogOwnsHistory()) return;

    window.history.pushState(this._browserHistoryState(layer), "", window.location.href);
  }

  private _replaceBrowserHistoryLayer(layer: BrowserHistoryLayer): void {
    if (this._syncingBrowserHistory) return;
    if (haDialogOwnsHistory()) return;

    window.history.replaceState(this._browserHistoryState(layer), "", window.location.href);
  }

  private _closeBrowserHistoryLayer(layer: BrowserHistoryLayer, close: () => void): void {
    if (!this._syncingBrowserHistory && this._browserHistoryEntry()?.layer === layer) {
      window.history.back();
      return;
    }

    close();
  }

  private readonly _handleBrowserPopState = (event: PopStateEvent): void => {
    const entry = this._browserHistoryEntry(event.state);

    this._datePickerHistoryClosing = false;
    this._syncingBrowserHistory = true;
    try {
      if (!entry) {
        this._closeBrowserHistoryOverlays();
        return;
      }

      this._openBrowserHistoryLayer(entry.layer);
    } finally {
      this._syncingBrowserHistory = false;
    }
  };

  private _openBrowserHistoryLayer(layer: BrowserHistoryLayer): void {
    this._datePickerOpen = layer === "date-picker";
    this._entityPickerOpen = layer === "target-picker";
    this._attributeMenuOpen = layer === "attribute-picker";

    if (layer === "date-picker") {
      const picker = this.renderRoot.querySelector("ha-date-range-picker") as (HTMLElement & { open?: () => void }) | null;
      picker?.open?.();
    }

    if (layer !== "attribute-picker") {
      this._attributeSearch = "";
    }
  }

  private _closeBrowserHistoryOverlays(): void {
    if (this._datePickerOpen) {
      this._closeDatePickerOverlay();
    }
    if (this._attributeMenuOpen || this._entityPickerOpen) {
      this._closePickerOverlay();
    }
  }

  private _closePickerOverlay(): void {
    this._attributeMenuOpen = false;
    this._entityPickerOpen = false;
    this._attributeSearch = "";
    this._sourceSettingsSourceId = undefined;
    this._closeEntityActions();
  }

  private _closeDatePickerOverlay(): void {
    if (!this._datePickerOpen) return;

    this._datePickerOpen = false;

    const picker = this.renderRoot.querySelector("ha-date-range-picker") as HTMLElement | null;
    // Use HA's cancellation event instead of Escape, which can dismiss a parent dialog.
    picker?.shadowRoot?.querySelector("date-range-picker")?.dispatchEvent(
      new Event("cancel-date-picker", { bubbles: true, composed: true })
    );
  }

  private _effectiveLineMode(): BetterHistoryLineMode | undefined {
    return this._runtimeLineMode ?? this.config?.lineMode ?? this.lineMode;
  }

  private _effectiveViewRange(): { start: Date; end: Date } {
    const loadedStart = this._resolved?.startDate ?? this._effectiveStartDate();
    const loadedEnd = this._rangeExtendsFuture()
      ? this._effectiveEndDate()
      : this._resolved?.endDate ?? this._effectiveEndDate();
    const start = this._viewStart && this._viewStart.getTime() >= loadedStart.getTime()
      ? this._viewStart
      : loadedStart;
    const end = this._viewEnd && this._viewEnd.getTime() <= loadedEnd.getTime()
      ? this._viewEnd
      : loadedEnd;

    if (end.getTime() <= start.getTime()) {
      return { start: loadedStart, end: loadedEnd };
    }

    const minSpan = this._minViewSpanMs();
    if (end.getTime() - start.getTime() >= minSpan) {
      return { start, end };
    }

    const loadedStartMs = loadedStart.getTime();
    const loadedEndMs = loadedEnd.getTime();
    const normalizedStart = Math.min(Math.max(start.getTime(), loadedStartMs), loadedEndMs - minSpan);

    return { start: new Date(normalizedStart), end: new Date(normalizedStart + minSpan) };
  }

  private _pickerEntities(): HassEntity[] {
    if (!this.hass) return [];

    const configEntityIds = this.config?.defaultEntities ?? [];

    return [...configEntityIds, ...this._customEntityIds]
      .filter((entityId) => typeof entityId === "string" && entityId !== "")
      .filter((entityId, index, entityIds) => entityIds.indexOf(entityId) === index)
      .map((entityId) => this.hass?.states[entityId])
      .filter((entity): entity is HassEntity => entity !== undefined);
  }

  private _fetchSources(): HistorySource[] {
    const sources: HistorySource[] = [];
    const seen = new Set<string>();

    if (this._resolved && !this._importedDataActive) {
      for (const s of this._activeResolvedSeries()) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          sources.push(resolvedSeriesToSource(s));
        }
      }
    }

    const interactiveSources = this._importedDataActive
      ? this._importedSources
      : [...this._targetSources(), ...this._selectedSources];
    for (const s of interactiveSources) {
      for (const source of this._expandedSelectedSources(s)) {
        if (!seen.has(source.id)) {
          seen.add(source.id);
          sources.push(source);
        }
      }
    }

    return sources;
  }

  private _selectedSourcesForDisplay(): HistorySource[] {
    const seen = new Set<string>();
    const sources: HistorySource[] = [];

    const displaySources = this._importedDataActive
      ? this._importedSources
      : [...this._targetSources(), ...this._selectedSources, ...this._pendingAddedSources];
    for (const source of displaySources) {
      if (seen.has(source.id)) continue;
      seen.add(source.id);
      sources.push(source);
    }

    return sources;
  }

  private _targetEntityIds(): string[] {
    return this.hass ? resolveTargetEntityIds(this.hass, this._selectedTargets) : [];
  }

  private _targetSources(): HistorySource[] {
    return this.hass ? targetEntitySources(this.hass, this._selectedTargets).map((source) => {
      const settings = this._targetSettings[source.entityId];
      return {
        ...source,
        decimals: settings?.decimals,
        unit: settings?.unit ?? source.unit,
        group: settings?.group,
      };
    }) : [];
  }

  private _isDefaultSource(source: HistorySource): boolean {
    return this._activeResolvedSeries().some((s) => s.id === source.id && s.forced !== false);
  }

  private _activeResolvedSeries(): ResolvedSeries[] {
    if (!this._resolved) return [];
    return this._resolved.series.filter((s) => !this._removedConfigSourceIds.includes(s.id));
  }

  private _activeResolvedConfig(): ResolvedConfig | undefined {
    if (!this._resolved) return undefined;
    return { ...this._resolved, series: this._activeResolvedSeries() };
  }

  private _reconcileRemovedConfigSourceIds(resolved: ResolvedConfig): void {
    if (this._removedConfigSourceIds.length === 0) return;

    const removableIds = new Set(
      resolved.series.filter((series) => series.forced === false).map((series) => series.id)
    );
    const next = this._removedConfigSourceIds.filter((id) => removableIds.has(id));

    if (next.length !== this._removedConfigSourceIds.length) {
      this._removedConfigSourceIds = next;
    }
  }

  private _resolvedTemperatureUnit(): string | undefined {
    return this._resolved?.series.find(
      (s) => s.scaleGroupKey === "group:temperature" && s.unit && isTemperatureUnit(s.unit)
    )?.unit;
  }

  private _lastFetchKey = "";
  private _lastFetchSources: HistorySource[] = [];
  private _lastHassResolveTime = 0;

  private _resolvedSourceValueTypePromotionPending(): boolean {
    if (!this.hass || this._importedDataActive) return false;

    const resolvedSourceIds = new Set(this._activeResolvedSeries().map((series) => series.id));
    return this._lastFetchSources.some((source) => {
      if (!resolvedSourceIds.has(source.id) || source.valueType !== "string") return false;

      const entity = this.hass?.states[source.entityId];
      if (!entity) return false;

      const currentSource = source.kind === "entity_attribute"
        ? attributeSource(entity, source.path ?? [])
        : entityStateSource(entity);

      return currentSource !== undefined && currentSource.valueType !== "string";
    });
  }

  protected willUpdate(changed: PropertyValues): void {
    this._data.debugPerformance = this.debugPerformance || this.config?.debugPerformance === true;

    const rollingRelativeRange = this._usesRollingRelativeRange();
    const effectiveRange = this._effectiveDateRange();
    const startTime = effectiveRange.start.getTime();
    const endTime = effectiveRange.end.getTime();
    const futureRange = this._rangeExtendsFuture();

    this._syncLiveClock();

    if (changed.has("hass") && (futureRange || rollingRelativeRange)) {
      this._data.updateLivePoints(this.hass, this._lastFetchSources, new Date(startTime), new Date(endTime));
    }

    const timeChanged = startTime !== this._prevStartTime || endTime !== this._prevEndTime;
    const containerChanged = this._containerWidth !== this._prevContainerWidth;
    const explicitRangeChanged = changed.has("_rangeStart")
      || changed.has("_rangeEnd")
      || changed.has("startDate")
      || changed.has("endDate")
      || changed.has("config")
      || changed.has("hours");
    const liveRangeTick = (futureRange || rollingRelativeRange) && timeChanged && !containerChanged && !explicitRangeChanged;
    this._suppressLiveRangeAnimation = liveRangeTick;

    if (timeChanged || containerChanged) {
      if (!liveRangeTick) {
        this._prevClipX.clear();
      }
      this._prevStartTime = startTime;
      this._prevEndTime = endTime;
      this._prevContainerWidth = this._containerWidth;
    }

    if (this._data.loading && this._data.series.length === 0) {
      this._prevClipX.clear();
    }

    const watch = ["_rangeStart", "_rangeEnd", "_selectedSources", "_selectedTargets", "_removedConfigSourceIds", "_scalePreferences", "hass", "config", "entities", "hours", "startDate", "endDate", "showDatePicker", "showEntityPicker", "showLegend", "showTooltip", "showGrid", "showScale", "autoScaleSplit", "width", "height", "lineMode", "lineWidth", "backgroundColor", "graphTitle", "titleFontFamily", "titleFontSize", "titleColor", "language", "debugPerformance", "attributeUnits", "_runtimeLineMode"];

    if (watch.some((p) => changed.has(p))) {
      const hassOnly = !watch.some((p) => p !== "hass" && changed.has(p));
      const externalDataChanged = changed.has("config") || changed.has("entities");

      if (externalDataChanged) {
        this._importedDataActive = false;
        this._importedSeriesMeta.clear();
        this._importedSources = [];
      }

      if (hassOnly) {
        const now = Date.now();
        const rounded = Math.floor(now / 1000) * 1000;
        const sourceValueTypePromotionPending = this._resolvedSourceValueTypePromotionPending();
        if ((futureRange || rollingRelativeRange) && this._lastFetchKey) {
          this._lastHassResolveTime = rounded;
          if (!rollingRelativeRange && !sourceValueTypePromotionPending) return;
        }
        if (!rollingRelativeRange && rounded === this._lastHassResolveTime && this._lastFetchKey && !sourceValueTypePromotionPending) return;
        this._lastHassResolveTime = rounded;
      }

      const resolved = resolveConfig({
        config: this.config,
        entities: this.entities,
        hours: this.hours,
        startDate: effectiveRange.start,
        endDate: effectiveRange.end,
        showDatePicker: this.showDatePicker,
        showEntityPicker: this.showEntityPicker,
        showLegend: this.showLegend,
        showTooltip: this.showTooltip,
        showGrid: this.showGrid,
        showScale: this.showScale,
        autoScaleSplit: this.autoScaleSplit,
        width: this.width,
        height: this.height,
        lineMode: this._effectiveLineMode(),
        lineWidth: this.lineWidth,
        backgroundColor: this.backgroundColor,
        title: this.graphTitle,
        titleFontFamily: this.titleFontFamily,
        titleFontSize: this.titleFontSize,
        titleColor: this.titleColor,
        language: this.language,
        hass: this.hass,
        attributeUnits: this.attributeUnits
      });

      this._reconcileRemovedConfigSourceIds(resolved);
      this._resolved = resolved;

      if (!this._rangeStart && !this._rangeEnd && !rollingRelativeRange) {
        this._rangeStart = resolved.startDate;
        this._rangeEnd = resolved.endDate;
      }

      if (!this._viewStart && !this._viewEnd && !rollingRelativeRange) {
        this._viewStart = resolved.startDate;
        this._viewEnd = resolved.endDate;
      }

      const sources = this._fetchSources();
      const sourceLoadSignature = sourceSetLoadSignature(sources);
      const fetchKey = rollingRelativeRange
        ? `${sourceLoadSignature}|rolling|${this._relativeRangeMs()}`
        : `${sourceLoadSignature}|${resolved.startDate.getTime()}|${resolved.endDate.getTime()}`;

      if (fetchKey !== this._lastFetchKey) {
        const previousSourceLoadSignature = sourceSetLoadSignature(this._lastFetchSources);
        const rangeChanged = sourceLoadSignature === previousSourceLoadSignature && this._lastFetchKey !== "";

        if (this._lastFetchSources.length > 0 && !rangeChanged) {
          const prevIds = new Set(this._lastFetchSources.map((s) => s.id));
          const currIds = new Set(sources.map((s) => s.id));
          const added = sources.filter((s) => !prevIds.has(s.id));
          const removed = this._lastFetchSources.filter((s) => !currIds.has(s.id)).map((s) => s.id);

          if (added.length > 0 && removed.length === 0) {
            this._lastFetchKey = fetchKey;
            this._lastFetchSources = sources;
            this._data.addSources(this.hass, added, resolved.startDate, resolved.endDate);
          } else if (removed.length > 0 && added.length === 0) {
            this._lastFetchKey = fetchKey;
            this._lastFetchSources = sources;
            this._data.removeSources(removed);
          } else {
            this._lastFetchKey = fetchKey;
            this._lastFetchSources = sources;
            this._data.fetch(this.hass, sources, resolved.startDate, resolved.endDate);
          }
        } else {
          this._lastFetchKey = fetchKey;
          this._lastFetchSources = sources;
          this._data.fetch(this.hass, sources, resolved.startDate, resolved.endDate);
        }
      }

      if (resolved.showDatePicker && !this._datePickerReady) {
        void preloadDatePicker().then(() => {
          this._datePickerReady = datePickerAvailable();
        });
      }

      if (resolved.showEntityPicker && !this._entityComponentsReady) {
        void preloadEntityPickerComponents().then(() => {
          this._entityComponentsReady = entityPickerAvailable();
        });
      }
      if (resolved.showEntityPicker && !this._targetPickerReady) {
        void ensureTargetPicker().then((ready) => {
          this._targetPickerReady = ready && customElements.get("ha-target-picker") !== undefined;
          this._targetPickerLoadComplete = true;
        });
      }
    }
  }

  protected updated(changed: PropertyValues): void {
    this._observeChartSurface();
    this._observeSurfaceHeader();
    if (changed.has("_attributeMenuOpen") && this._attributeMenuOpen) {
      this._positionEntityMenu();
    }
    if (changed.has("_sourceSettingsSourceId") && this._sourceSettingsSourceId) {
      this._positionSourceSettingsPopover();
    }
    if (changed.has("_entityActionsEntityId") && this._entityActionsEntityId) {
      this._positionEntityActionsPopover();
      this.renderRoot.querySelector<HTMLElement>(".entity-actions-item")?.focus();
    }
    if (
      changed.has("_attributeMenuOpen") ||
      changed.has("_entityPickerOpen") ||
      changed.has("_datePickerOpen") ||
      changed.has("_sourceSettingsSourceId") ||
      changed.has("_entityActionsEntityId")
    ) {
      this._emitPickerOverlayState();
    }
    this._emitGraphVisibilityState();
    this._animateClipPaths();
    this._data.clearChangedSourceIds();
    this._wasLoading = this._data.loading;
    this._suppressLiveRangeAnimation = false;
  }

  private _emitPickerOverlayState(): void {
    const open = this._datePickerOpen
      || this._attributeMenuOpen
      || this._entityPickerOpen
      || this._sourceSettingsSourceId !== undefined
      || this._entityActionsEntityId !== undefined;
    if (open === this._lastPickerOverlayOpen) return;

    this._lastPickerOverlayOpen = open;
    this.dispatchEvent(
      new CustomEvent("picker-overlay-changed", {
        detail: { open },
        bubbles: true,
        composed: true
      })
    );
  }

  private _onDateRangeChanged(startDate: Date, endDate: Date): void {
    this._rangeStart = startDate;
    this._rangeEnd = endDate;
    this._viewStart = startDate;
    this._viewEnd = endDate;

    this.dispatchEvent(
      new CustomEvent("range-changed", {
        detail: { startDate, endDate },
        bubbles: true,
        composed: true
      })
    );

    void this.requestUpdate();
  }

  private _onDatePickerOpened(): void {
    if (this._datePickerOpen || this._datePickerHistoryClosing) return;

    this._datePickerOpen = true;
    this._pushBrowserHistoryLayer("date-picker");
  }

  private _onDatePickerClosed(): void {
    if (!this._datePickerOpen) return;

    // Consume the native close before the asynchronous history traversal.
    this._datePickerOpen = false;
    this._datePickerHistoryClosing = !this._syncingBrowserHistory
      && this._browserHistoryEntry()?.layer === "date-picker";
    if (this._datePickerHistoryClosing) {
      window.history.back();
    }
  }

  private _pickScaleGroup(source: HistorySource, existing: RenderableSeries[], aliasGraphKeys?: string[]): string {
    if (source.valueType !== "number") return `series:${source.id}`;
    const group = sourceGroup(source);
    if (group) {
      const graphIndex = scaleGroupIndex(group);

      if (graphIndex !== undefined) {
        const graphKeys = aliasGraphKeys ?? this._scaleGraphKeys(existing);
        const graphKey = graphKeys[graphIndex - 1];

        if (graphKey) return graphKey;
      }

      return `group:${group}`;
    }

    const climateTemperatureAttribute = source.entityId.startsWith("climate.")
      && source.path?.length === 1
      && CLIMATE_TEMPERATURE_ATTRIBUTES.has(source.path[0]);

    if (source.unit) {
      const existingMatch = existing.find(
        (s) => s.valueType === "number" && (
          s.unit === source.unit || isSameTemperatureUnit(s.unit, source.unit)
        )
      );
      if (existingMatch) return existingMatch.scaleGroupKey;

      const match = this._resolved?.series.find(
        (s) => s.valueType === "number" && (
          s.unit === source.unit || isSameTemperatureUnit(s.unit, source.unit)
        )
      );
      if (match) return match.scaleGroupKey;

      const tempGroup = this._resolved?.series.find(
        (s) => s.scaleGroupKey === "group:temperature"
      );
      if (tempGroup && isTemperatureUnit(source.unit)) return tempGroup.scaleGroupKey;

      const existingTemperatureGroup = existing.find(
        (s) => s.scaleGroupKey === "group:temperature"
      );
      if (existingTemperatureGroup && isTemperatureUnit(source.unit)) return existingTemperatureGroup.scaleGroupKey;
    }

    if (climateTemperatureAttribute) {
      const existingTemperatureGroup = existing.find(
        (s) => s.valueType === "number" && s.unit !== undefined && isTemperatureUnit(s.unit)
      );
      if (existingTemperatureGroup) return existingTemperatureGroup.scaleGroupKey;

      return "group:temperature";
    }

    return source.unit ? `unit:${source.unit}` : `series:${source.id}`;
  }

  private _scaleGraphKeys(series: RenderableSeries[]): string[] {
    return [...new Set(series
      .filter((s) => s.valueType === "number" || s.valueType === "boolean")
      .map((s) => s.valueType === "boolean" ? "group:boolean" : s.scaleGroupKey))];
  }

  private _usesScaleGraphAlias(source: HistorySource): boolean {
    return source.valueType === "number" && scaleGroupIndex(sourceGroup(source)) !== undefined;
  }

  private _renderSeriesFromSource(
    source: HistorySource,
    fetched: HistorySeries | undefined,
    scaleGroupKey: string,
    colorIndex: number,
    unit = source.unit
  ): RenderableSeries {
    const climateAttr = source.entityId.startsWith("climate.") && source.path?.length === 1 ? source.path[0] : undefined;
    const importedMeta = this._importedSeriesMeta.get(source.id);

    return {
      id: source.id,
      entity: source.entityId,
      label: source.label,
      color: importedMeta?.color ?? (climateAttr ? CLIMATE_ATTR_COLORS[climateAttr] : undefined) ?? paletteColor(colorIndex),
      unit,
      decimals: source.decimals,
      scaleGroupKey,
      scaleMode: "auto",
      scalePreference: this._effectiveScalePreference(source.id, source.scalePreference ?? importedMeta?.scalePreference),
      lineMode: this._runtimeLineMode ?? importedMeta?.lineMode ?? this._defaultLineMode(),
      lineWidth: this._defaultLineWidth(),
      showPoints: importedMeta?.showPoints ?? false,
      pointRadius: importedMeta?.pointRadius ?? DEFAULT_POINT_RADIUS,
      valueType: source.valueType,
      points: fetched?.points ?? []
    };
  }

  private _unitForScaleGroup(source: HistorySource, scaleGroupKey: string, existing: RenderableSeries[]): string | undefined {
    if (!source.unit || !isTemperatureUnit(source.unit)) return source.unit;

    const existingMatch = existing.find(
      (s) => s.scaleGroupKey === scaleGroupKey && isSameTemperatureUnit(s.unit, source.unit)
    );
    if (existingMatch?.unit) return existingMatch.unit;

    const resolvedMatch = this._activeResolvedSeries().find(
      (s) => s.scaleGroupKey === scaleGroupKey && isSameTemperatureUnit(s.unit, source.unit)
    );

    return resolvedMatch?.unit ?? source.unit;
  }

  private _defaultLineMode(): BetterHistoryLineMode {
    const mode = this._effectiveLineMode();

    return mode === "line" || mode === "column" ? mode : "stair";
  }

  private _defaultLineWidth(): string {
    const lineWidth = this.config?.lineWidth ?? this.lineWidth;

    if (typeof lineWidth === "number") {
      return Number.isFinite(lineWidth) && lineWidth >= 0 ? String(lineWidth) : "2.5";
    }

    if (typeof lineWidth === "string" && lineWidth.trim() !== "") {
      return lineWidth.trim();
    }

    return "2.5";
  }

  private _effectiveScalePreference(seriesId: string, fallback: "auto" | "primary" | "secondary" | undefined): "auto" | "primary" | "secondary" {
    return this._scalePreferences[seriesId] ?? fallback ?? "auto";
  }

  private _showImportButton(): boolean {
    return this.showImportButton || this.config?.showImportButton === true;
  }

  private _showExportButton(): boolean {
    return this.config?.showExportButton !== false && this.showExportButton;
  }

  private _showTimeRangeSelector(): boolean {
    return this.config?.showTimeRangeSelector !== false && this.showTimeRangeSelector;
  }

  private _allSeriesHaveExplicitLineMode(): boolean {
    // Picker-added sources always follow the global/runtime mode — buttons are always relevant.
    if (this._selectedSourcesForDisplay().length > 0) return false;
    // A global lineMode covers every series that has no per-series override.
    if (this.config?.lineMode != null) return true;
    // Mirror resolveConfig: config.series takes precedence over defaultEntities when non-empty.
    const series = this.config?.series;
    if (series && series.length > 0) {
      return series.every((s) => s.lineMode != null);
    }
    // No config series — defaultEntities or prop entities are used, no per-series lineMode possible.
    return false;
  }

  private _showLineModeButtons(): boolean {
    if (this._allSeriesHaveExplicitLineMode()) return false;
    return this.config?.showLineModeButtons !== false && this.showLineModeButtons;
  }

  private _hasForcedConfigSeries(): boolean {
    return this._activeResolvedSeries().some((series) => series.forced !== false);
  }

  private _buildRenderSeries(): RenderableSeries[] {
    if (!this._resolved && !this._importedDataActive) return [];

    const result: RenderableSeries[] = this._importedDataActive ? [] : this._activeResolvedSeries().flatMap((resolved) => {
      const fetched = this._data.series.find((s) => s.source.id === resolved.id);

      return [
        {
          id: resolved.id,
          entity: resolved.entity,
          label: resolved.label,
          color: resolved.color,
          unit: resolved.unit,
          decimals: resolved.decimals,
          scaleGroupKey: resolved.scaleGroupKey,
          scaleMode: resolved.scaleMode,
          scaleMin: resolved.scaleMin,
          scaleMax: resolved.scaleMax,
          scalePreference: this._effectiveScalePreference(resolved.id, resolved.scalePreference),
          lineMode: this._runtimeLineMode ?? resolved.lineMode,
          lineWidth: resolved.lineWidth,
          showPoints: resolved.showPoints,
          pointRadius: resolved.pointRadius,
          valueType: resolved.valueType,
          points: fetched?.points ?? []
        }
      ];
    });

    const pendingSources: Array<{ source: HistorySource; fetched: HistorySeries | undefined }> = [];
    const pendingIds = new Set(result.map((s) => s.id));

    for (const selectedSource of this._selectedSourcesForDisplay()) {
      for (const source of this._expandedSelectedSources(selectedSource)) {
        if (pendingIds.has(source.id)) continue;

        const fetched = this._data.series.find((s) => s.source.id === source.id);

        pendingIds.add(source.id);
        pendingSources.push({ source, fetched });
      }
    }

    const aliasSeed = [...result];
    const pendingScalePlacement = new Map<string, { scaleGroupKey: string; unit?: string }>();

    for (const { source, fetched } of pendingSources) {
      if (this._usesScaleGraphAlias(source)) continue;
      const scaleGroupKey = this._pickScaleGroup(source, aliasSeed);
      const unit = this._unitForScaleGroup(source, scaleGroupKey, aliasSeed);

      pendingScalePlacement.set(source.id, { scaleGroupKey, unit });

      aliasSeed.push(this._renderSeriesFromSource(
        source,
        fetched,
        scaleGroupKey,
        aliasSeed.length,
        unit
      ));
    }

    const aliasGraphKeys = this._scaleGraphKeys(aliasSeed);

    for (const { source, fetched } of pendingSources) {
      const placement = pendingScalePlacement.get(source.id);
      const scaleGroupKey = placement?.scaleGroupKey ?? this._pickScaleGroup(source, result, aliasGraphKeys);

      result.push(this._renderSeriesFromSource(
        source,
        fetched,
        scaleGroupKey,
        result.length,
        placement?.unit ?? this._unitForScaleGroup(source, scaleGroupKey, aliasSeed)
      ));
    }

    return normalizeRenderableTemperatureUnitSeries(result);
  }

  private _chartSourceKey(): string {
    return [
      ...((this._importedDataActive ? [] : this._activeResolvedSeries()).map((source) => [
        source.id,
        source.label,
        source.color,
        source.unit ?? "",
        source.decimals ?? "",
        source.scaleGroupKey,
        source.scaleMode,
        source.scaleMin ?? "",
        source.scaleMax ?? "",
        this._effectiveScalePreference(source.id, source.scalePreference),
        source.lineMode,
        source.lineWidth,
        source.showPoints,
        source.pointRadius,
        source.valueType
      ].join("~")) ?? []),
      ...this._selectedSourcesForDisplay().flatMap((source) => this._expandedSelectedSources(source)).map((effectiveSource) => {
        return [
          effectiveSource.id,
          effectiveSource.label,
          effectiveSource.kind,
          effectiveSource.unit ?? "",
          effectiveSource.decimals ?? "",
          sourceGroup(effectiveSource) ?? "",
          this._effectiveScalePreference(effectiveSource.id, effectiveSource.scalePreference),
          effectiveSource.valueType,
          this._defaultLineMode(),
          this._defaultLineWidth(),
          false,
          DEFAULT_POINT_RADIUS
        ].join("~");
      })
    ].join("|");
  }

  private _chartData(): ChartRenderData {
    const hiddenKey = this._hiddenSeriesIds.join("|");
    const sourceKey = this._chartSourceKey();
    const cache = this._chartRenderCache;
    const viewRange = this._effectiveViewRange();
    const startTime = viewRange.start.getTime();
    const endTime = viewRange.end.getTime();
    const containerWidth = this._containerWidth;
    const extendStairToEnd = !this._data.loading;
    const autoScaleSplit = this._resolved?.autoScaleSplit ?? true;

    if (
      cache &&
      cache.seriesRef === this._data.series &&
      cache.sourceKey === sourceKey &&
      cache.hiddenKey === hiddenKey &&
      cache.startTime === startTime &&
      cache.endTime === endTime &&
      cache.extendStairToEnd === extendStairToEnd &&
      cache.autoScaleSplit === autoScaleSplit &&
      cache.containerWidth === containerWidth
    ) {
      return cache.data;
    }

    const maxXTicks = this._maxXTicks();
    const all = this._buildRenderSeries();
    const visible = all.filter((s) => !this._hiddenSeriesIds.includes(s.id));
    const timeBounds = { start: startTime, end: Math.max(endTime, startTime + 1) };
    const debugPerformance = this._data.debugPerformance;
    const chartBuildStart = debugPerformance ? performanceNow() : 0;
    const data = buildChartData(
      all,
      visible,
      timeBounds,
      this._resolved?.disableClimateOverlay ?? false,
      maxXTicks,
      extendStairToEnd,
      autoScaleSplit
    );
    const chartBuildDurationMs = debugPerformance ? performanceNow() - chartBuildStart : 0;

    if (debugPerformance) {
      logPerformance(debugPerformance, "chart.build_data", {
        allSeriesCount: all.length,
        visibleSeriesCount: visible.length,
        pointCount: visible.reduce((total, series) => total + series.points.length, 0),
        groupCount: data.numericScales.length,
        segmentCount: data.segments.length,
        lineCount: data.numericLines.length,
        buildDurationMs: Math.round(chartBuildDurationMs)
      });
    }

    this._chartRenderCache = {
      seriesRef: this._data.series,
      sourceKey,
      hiddenKey,
      startTime,
      endTime,
      extendStairToEnd,
      autoScaleSplit,
      containerWidth,
      data
    };

    return data;
  }

  private _graphGroups(data: ChartRenderData): GraphGroup[] {
    const maxXTicks = this._maxXTicks();
    const graphHeight = this._graphHeightFor(data);
    const cache = this._graphGroupRenderCache;

    if (
      cache &&
      cache.dataRef === data &&
      cache.maxXTicks === maxXTicks &&
      cache.graphHeight === graphHeight
    ) {
      return cache.groups;
    }

    const groups = buildGraphGroups(data, maxXTicks, graphHeight);
    this._graphGroupRenderCache = { dataRef: data, maxXTicks, graphHeight, groups };

    return groups;
  }

  private _lineTargetX(line: NumericLineRenderData): number {
    const points = line.points.split(" ");
    const lastPoint = points[points.length - 1];
    const targetX = lastPoint ? parseFloat(lastPoint.split(",")[0]) : 0;

    return Number.isFinite(targetX) ? targetX : 0;
  }

  private _lineDomKey(lineId: string, graphIndex: number): string {
    return `${graphIndex}:${lineId}`;
  }

  private _safeLineDomId(lineDomKey: string): string {
    return lineDomKey.replace(/[^a-zA-Z0-9]/g, "_");
  }

  private _shouldAnimateLine(line: NumericLineRenderData, lineDomKey: string, targetX = this._lineTargetX(line)): boolean {
    const prevX = this._prevClipX.get(lineDomKey) ?? 0;

    return this._data.loading
      && !this._suppressLineAnimation
      && !this._suppressLiveRangeAnimation
      && this._data.changedSourceIds.has(line.id)
      && targetX > prevX;
  }

  private _graphHeightFor(data: ChartRenderData): number {
    if (!this._chartSurfaceConstrained || this._chartSurfaceHeight <= 0) return GRAPH_HEIGHT;

    const graphCount = this._graphCountFor(data);
    const measuredOverhead = this._measuredGraphLayout?.graphCount === graphCount
      ? this._measuredGraphLayout.overheadHeight
      : undefined;
    const estimatedOverhead = this._estimatedGraphOverhead(data, graphCount);
    const staticCanvasHeight = measuredOverhead ?? estimatedOverhead;
    const availableForGraphs = this._chartSurfaceHeight - staticCanvasHeight;
    const plotWidth = this._containerWidth > 0
      ? this._containerWidth * PLOT_WIDTH / CHART_WIDTH
      : PLOT_WIDTH;
    const maxHeight = Math.max(
      GRAPH_HEIGHT,
      Math.min(
        Math.floor(plotWidth * MAX_GRAPH_HEIGHT_TO_PLOT_WIDTH),
        Math.floor((this._chartSurfaceHeight / graphCount) * MAX_GRAPH_HEIGHT_TO_SURFACE),
        MAX_GRAPH_HEIGHT_ABSOLUTE
      )
    );
    const constrainedHeight = Math.floor(Math.max(0, availableForGraphs) / graphCount);
    const height = Math.min(constrainedHeight, maxHeight);

    return Math.max(MIN_GRAPH_HEIGHT, height);
  }

  private _graphCountFor(data: ChartRenderData): number {
    return Math.max(
      new Set(data.numericScales.map((scale) => scale.graphKey)).size,
      data.allSeries.some((s) => s.valueType !== "number" && s.valueType !== "boolean") ? 1 : 0,
      1
    );
  }

  private _estimatedGraphOverhead(data: ChartRenderData, graphCount: number): number {
    const segmentCount = data.allSeries.filter((s) => s.valueType !== "number" && s.valueType !== "boolean").length;
    const legendHeight = (this._resolved?.showLegend ?? true) ? graphCount * 30 : 0;

    return graphCount * (GRAPH_TOP + 18 + 16) + legendHeight + (segmentCount > 0 ? 10 + segmentCount * SEGMENT_ROW_HEIGHT : 0);
  }

  private _graphAxisGutters(groups: GraphGroup[]): GraphAxisGutters {
    const showScale = this._resolved?.showScale ?? true;
    if (!showScale) return { left: "0px", right: "0px" };

    let left = 0;
    let right = 0;

    for (const group of groups) {
      const leftAxisDots = this._axisSeriesDots(group, "left");
      const rightAxisDots = this._axisSeriesDots(group, "right");
      const leftMarkerCount = leftAxisDots.length || (this._draggingAxisSeriesId ? 1 : 0);
      const rightMarkerCount = rightAxisDots.length || (this._draggingAxisSeriesId ? 1 : 0);

      left = Math.max(left, axisGutterWidthPx(group.yLabels, leftMarkerCount));
      right = Math.max(right, axisGutterWidthPx(group.rightYLabels, rightMarkerCount));
    }

    return { left: `${left}px`, right: `${right}px` };
  }

  private _renderGraphGroup(group: GraphGroup, graphIndex: number, gutters: GraphAxisGutters): TemplateResult {
    const showLegend = this._resolved?.showLegend ?? true;
    const showGrid = this._resolved?.showGrid ?? true;
    const showScale = this._resolved?.showScale ?? true;
    const seriesIds = group.series.map((series) => series.id).join("|");
    const leftAxisDots = showScale ? this._axisSeriesDots(group, "left") : [];
    const rightAxisDots = showScale ? this._axisSeriesDots(group, "right") : [];
    const plotBottom = GRAPH_TOP + group.graphHeight;
    const xLabelTop = plotBottom + 3;
    const segmentStartY = plotBottom + X_AXIS_LABEL_SPACE + 6;

    return html`
      <div class="graph-section">
        <div class="graph-row" style=${`--axis-label-gap:${AXIS_LABEL_GAP_PX}px;--axis-left-gutter:${gutters.left};--axis-right-gutter:${gutters.right};`}>
          <div
            class="axis-labels axis-labels--left"
            style="height:${group.canvasHeight}px"
            @dragover=${(event: DragEvent) => this._onAxisDragOver("left", event)}
            @dragleave=${(event: DragEvent) => this._onAxisDragLeave("left", event)}
            @drop=${(event: DragEvent) => this._onAxisDrop(group, "left", event)}
          >
            ${showScale ? this._renderAxisColorDots(group, leftAxisDots, "left") : nothing}
            ${showScale
              ? group.yLabels.map(
                  (label) => html`<span class="y-axis-label y-axis-label--left" style="top:${label.y.toFixed(1)}px;">${label.value}</span>`
                )
              : nothing}
          </div>
          <div
            class="graph-canvas"
            data-series-ids=${seriesIds}
            style="height:${group.canvasHeight}px"
            @wheel=${(event: WheelEvent) => this._onGraphWheel(event)}
            @pointerdown=${(event: PointerEvent) => this._onGraphPointerDown(event)}
            @pointermove=${(event: PointerEvent) => this._onGraphPointerMove(event)}
            @pointerup=${(event: PointerEvent) => this._onGraphPointerEnd(event)}
            @pointercancel=${(event: PointerEvent) => this._onGraphPointerEnd(event)}
          >
            <svg
              viewBox="${PLOT_LEFT} 0 ${PLOT_WIDTH} ${group.svgHeight}"
              height="${group.svgHeight}"
              preserveAspectRatio="none"
            >
              ${showGrid
                ? group.xLabels.map(
                    (label) => svg`
                      <line class="grid-line grid-line--vertical" x1=${label.x.toFixed(1)} y1=${PLOT_TOP} x2=${label.x.toFixed(1)} y2=${plotBottom}></line>
                    `
                  )
                : nothing}
              ${showGrid
                ? group.yLabels.map(
                    (label) => svg`
                      <line class="grid-line grid-line--horizontal" x1=${PLOT_LEFT} y1=${label.y.toFixed(1)} x2=${PLOT_RIGHT} y2=${label.y.toFixed(1)}></line>
                    `
                  )
                : nothing}
              <defs>
                ${group.lines.map((line) => {
                  const lineDomKey = this._lineDomKey(line.id, graphIndex);
                  const safeId = this._safeLineDomId(lineDomKey);
                  const clipId = `clip-${safeId}`;
                  const rectId = `rect-${safeId}`;
                  const targetX = this._lineTargetX(line);
                  const initialX = this._shouldAnimateLine(line, lineDomKey, targetX)
                    ? this._prevClipX.get(lineDomKey) ?? 0
                    : targetX;
                  return svg`
                    <clipPath id=${clipId}>
                      <rect id=${rectId} x="0" y="0" width=${initialX} height=${group.svgHeight}></rect>
                    </clipPath>
                  `;
                })}
              </defs>
              ${group.heatingAreas.map(
                (area) => svg`<polygon class="climate-heating-area" points=${area.points}></polygon>`
              )}
              ${group.columns.map(
                (col) => svg`<rect class="column" x=${col.x.toFixed(1)} y=${col.y.toFixed(1)} width=${col.width.toFixed(1)} height=${col.height.toFixed(1)} fill=${col.fill}></rect>`
              )}
              ${group.lines.map(
                (line) => {
                  const lineDomKey = this._lineDomKey(line.id, graphIndex);
                  const safeId = this._safeLineDomId(lineDomKey);
                  const clipId = `clip-${safeId}`;
                  const targetX = this._lineTargetX(line);
                  const needAnim = this._shouldAnimateLine(line, lineDomKey, targetX);

                  return svg`<polyline class="line" style=${`--better-history-line-width:${line.lineWidth};`} clip-path="url(#${clipId})" data-line-id=${line.id} data-line-dom-key=${lineDomKey} data-animate-clip=${needAnim ? "true" : nothing} data-target-x=${targetX} points=${line.points} stroke=${line.color}></polyline>`;
                }
              )}
              ${group.pointMarkers.map((markers) => {
                const lineDomKey = this._lineDomKey(markers.id, graphIndex);
                const clipId = `clip-${this._safeLineDomId(lineDomKey)}`;

                return svg`
                  <path
                    class="point-markers"
                    style=${`--better-history-point-diameter:${markers.radius * 2};`}
                    clip-path="url(#${clipId})"
                    d=${markers.path}
                    stroke=${markers.color}
                  ></path>
                `;
              })}
              ${group.segments.map(
                (seg) => svg`<rect class="segment" x=${seg.x} y=${seg.y} width=${seg.width} height="9" fill=${seg.fill}></rect>`
              )}
              ${group.series
                .filter((s) => s.valueType !== "number" && s.valueType !== "boolean")
                .map((s, ni) => {
                  const y = segmentStartY + ni * SEGMENT_ROW_HEIGHT;
                  return svg`<rect class="segment-border" x=${PLOT_LEFT} y=${y} width=${PLOT_WIDTH} height="9" fill="none" stroke=${s.color}></rect>`;
                })}
              ${showScale
                ? svg`<line class="axis" x1=${PLOT_LEFT} y1=${PLOT_TOP} x2=${PLOT_LEFT} y2=${plotBottom}></line>`
                : nothing}
              ${showScale && group.rightYLabels.length > 0
                ? svg`<line class="axis" x1=${PLOT_RIGHT} y1=${PLOT_TOP} x2=${PLOT_RIGHT} y2=${plotBottom}></line>`
                : nothing}
              ${showScale
                ? svg`<line class="axis" x1=${PLOT_LEFT} y1=${plotBottom} x2=${PLOT_RIGHT} y2=${plotBottom}></line>`
                : nothing}
              ${showScale && group.scale
                ? group.yLabels.map(
                    (label) => svg`
                      <line class="axis tick" x1=${PLOT_LEFT} y1=${label.y.toFixed(1)} x2=${PLOT_LEFT + 4} y2=${label.y.toFixed(1)}></line>
                    `
                  )
                : nothing}
              ${showScale
                ? group.rightYLabels.map(
                    (label) => svg`
                      <line class="axis tick" x1=${PLOT_RIGHT - 4} y1=${label.y.toFixed(1)} x2=${PLOT_RIGHT} y2=${label.y.toFixed(1)}></line>
                    `
                  )
                : nothing}
            </svg>
            ${showScale
              ? group.xLabels.map(
                  (label) => {
                    const pct = (((label.x - PLOT_LEFT) / PLOT_WIDTH) * 100).toFixed(2);
                    return html`<span class="x-axis-label ${label.bold ? "x-axis-label--bold" : ""}" style="left:${pct}%;top:${xLabelTop}px;">${label.label}</span>`;
                  }
                )
              : nothing}
          </div>
          <div
            class="axis-labels axis-labels--right"
            style="height:${group.canvasHeight}px"
            @dragover=${(event: DragEvent) => this._onAxisDragOver("right", event)}
            @dragleave=${(event: DragEvent) => this._onAxisDragLeave("right", event)}
            @drop=${(event: DragEvent) => this._onAxisDrop(group, "right", event)}
          >
            ${showScale ? this._renderAxisColorDots(group, rightAxisDots, "right") : nothing}
            ${showScale
              ? group.rightYLabels.map(
                  (label) => html`<span class="y-axis-label y-axis-label--right" style="top:${label.y.toFixed(1)}px;">${label.value}</span>`
                )
              : nothing}
          </div>
        </div>
        ${showLegend && group.allSeries.length > 0
          ? html`
            <div class="graph-legend">
              ${group.allSeries.map((s) => {
                const hidden = this._hiddenSeriesIds.includes(s.id);
                const swatchStyle =
                  s.valueType === "string"
                    ? `background:color-mix(in srgb,${s.color} 30%,transparent);border:1px solid ${s.color};`
                    : `background:${s.color};`;
                return html`
                  <button class="legend-item" ?hidden-series=${hidden} @click=${() => this._toggleSeries(s.id)}>
                    <span class="swatch" style=${swatchStyle}></span>
                    <span class="legend-label">${s.label}</span>
                  </button>
                `;
              })}
            </div>
          `
          : nothing}
      </div>
    `;
  }

  private _axisSeriesDots(group: GraphGroup, axis: "left" | "right"): RenderableSeries[] {
    const axisIds = new Set(group.scales.filter((scale) => scale.axis === axis).flatMap((scale) => [...scale.ids]));

    return group.series.filter((series) =>
      (series.valueType === "number" || series.valueType === "boolean") && axisIds.has(series.id)
    );
  }

  private _renderAxisColorDots(
    group: GraphGroup,
    series: RenderableSeries[],
    side: "left" | "right"
  ): TemplateResult | typeof nothing {
    const draggingAxisSeriesId = this._draggingAxisSeriesId;
    if (series.length === 0 && !draggingAxisSeriesId) return nothing;
    const dropState = this._axisDropTarget === side && draggingAxisSeriesId
      ? this._canDropAxisSeries(group, draggingAxisSeriesId, side) ? "valid" : "invalid"
      : undefined;
    const dropPreviewColor = dropState === "valid" && draggingAxisSeriesId
      ? group.series.find((item) => item.id === draggingAxisSeriesId)?.color
      : undefined;

    return html`
      <span
        class="axis-color-dots axis-color-dots--${side}"
        style="top:${PLOT_TOP - 17}px;"
        data-drop-state=${dropState ?? nothing}
        @dragover=${(event: DragEvent) => this._onAxisDragOver(side, event)}
        @dragleave=${() => this._onAxisDragLeave(side)}
        @drop=${(event: DragEvent) => this._onAxisDrop(group, side, event)}
        @touchstart=${(event: TouchEvent) => this._onAxisDotsTouchStart(group, side, event)}
      >
        ${dropPreviewColor && side === "left"
          ? html`<span class="axis-drop-preview"><span class="axis-color-dot" style="background:${dropPreviewColor};"></span></span>`
          : nothing}
        ${series.map((item) => {
          const draggable = this._canDragAxisSeries(group, item.id, side);
          return html`
            <span
              class="axis-color-dot-hit axis-color-dot-hit--${side}"
              style="color:${item.color};"
              data-series-id=${item.id}
              draggable=${draggable}
              ?dragging=${this._draggingAxisSeriesId === item.id}
              title=${item.label}
              @dragstart=${(event: DragEvent) => this._onAxisDotDragStart(group, item.id, side, event)}
              @dragend=${() => this._onAxisDotDragEnd()}
              @contextmenu=${(event: Event) => event.preventDefault()}
            >
              <span class="axis-color-dot" style="background:${item.color};"></span>
            </span>
          `;
        })}
        ${dropPreviewColor && side === "right"
          ? html`<span class="axis-drop-preview"><span class="axis-color-dot" style="background:${dropPreviewColor};"></span></span>`
          : nothing}
      </span>
    `;
  }

  private _axisDraggableSeries(group: GraphGroup): RenderableSeries[] {
    const numeric = group.series.filter((series) => series.valueType === "number" || series.valueType === "boolean");
    const units = new Set(numeric.map((series) => axisUnitKey(series.unit)));

    return numeric.length >= 2 && units.size === 1 ? numeric : [];
  }

  private _canDragAxisSeries(group: GraphGroup, seriesId: string, side: "left" | "right"): boolean {
    return this._canDropAxisSeries(group, seriesId, side === "left" ? "right" : "left");
  }

  private _canDropAxisSeries(group: GraphGroup, seriesId: string, target: "left" | "right"): boolean {
    const draggable = this._axisDraggableSeries(group);
    const source = draggable.find((series) => series.id === seriesId);
    if (!source) return false;

    const targetScale = group.scales.find((scale) => scale.axis === target);
    if (!targetScale) return target === "right";

    const targetSeries = group.series.filter((series) => targetScale.ids.has(series.id));
    return targetSeries.every((series) => axisUnitKey(series.unit) === axisUnitKey(source.unit));
  }

  private _onAxisDotDragStart(group: GraphGroup, seriesId: string, side: "left" | "right", event: DragEvent): void {
    if (!this._canDragAxisSeries(group, seriesId, side)) {
      event.preventDefault();
      return;
    }

    this._draggingAxisSeriesId = seriesId;
    event.dataTransfer?.setData("text/plain", seriesId);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  }

  private _clearAxisDrag(): void {
    this._draggingAxisSeriesId = undefined;
    this._axisDropTarget = undefined;
  }

  private _onAxisDotDragEnd(): void {
    this._clearAxisDrag();
  }

  private _onAxisDragOver(target: "left" | "right", event: DragEvent): void {
    const seriesId = this._draggingAxisSeriesId ?? event.dataTransfer?.getData("text/plain");
    if (!seriesId) return;

    this._axisDropTarget = target;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
  }

  private _onAxisDragLeave(target: "left" | "right", event?: DragEvent): void {
    const current = event?.currentTarget;
    const related = event?.relatedTarget;
    if (current instanceof Node && related instanceof Node && current.contains(related)) return;

    if (this._axisDropTarget === target) {
      this._axisDropTarget = undefined;
    }
  }

  private _onAxisDrop(group: GraphGroup, target: "left" | "right", event?: DragEvent): void {
    const seriesId = this._draggingAxisSeriesId ?? event?.dataTransfer?.getData("text/plain");
    if (!seriesId) return;

    event?.preventDefault();
    this._axisDropTarget = undefined;

    if (!this._canDropAxisSeries(group, seriesId, target)) {
      return;
    }

    this._scalePreferences = {
      ...this._scalePreferences,
      [seriesId]: target === "right" ? "secondary" : "primary"
    };
  }

  private _onAxisDotsTouchStart(group: GraphGroup, side: "left" | "right", event: TouchEvent): void {
    const touch = event.touches?.[0];
    const target = event.currentTarget as HTMLElement | null;
    if (!touch || !target) return;

    const nearest = this._nearestAxisDot(target, touch.clientX, touch.clientY);
    if (!nearest) return;

    this._onAxisDotTouchStart(group, nearest, side, event);
  }

  private _nearestAxisDot(container: HTMLElement, x: number, y: number): string | undefined {
    let best: { id: string; distance: number } | undefined;

    container.querySelectorAll<HTMLElement>(".axis-color-dot-hit[data-series-id]").forEach((dot) => {
      const id = dot.dataset.seriesId;
      if (!id) return;

      const rect = dot.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const distance = Math.hypot(x - centerX, y - centerY);

      if (!best || distance < best.distance) {
        best = { id, distance };
      }
    });

    return best?.id;
  }

  private _onAxisDotTouchStart(group: GraphGroup, seriesId: string, side: "left" | "right", event: TouchEvent): void {
    if (!this._canDragAxisSeries(group, seriesId, side)) return;
    event.preventDefault();

    const series = group.series.find((s) => s.id === seriesId);
    if (!series) return;

    const graphRow = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".graph-row");
    this._draggingAxisSeriesId = seriesId;

    const preview = this.renderRoot?.querySelector<HTMLElement>(".axis-touch-drag-preview");
    if (preview) {
      preview.style.display = "block";
      preview.style.background = series.color;
      const touch = event.touches?.[0];
      if (touch) {
        this._positionAxisTouchPreview(preview, touch);
      }
    }

    const onMove = (e: TouchEvent) => {
      e.preventDefault();
      const touch = e.touches[0];
      if (!touch) return;
      this._axisDropTarget = graphRow ? this._touchDropTarget(graphRow, touch.clientX, touch.clientY) : undefined;
      if (preview) {
        this._positionAxisTouchPreview(preview, touch);
      }
    };

    const onEnd = () => {
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
      if (preview) {
        preview.style.display = "none";
        preview.style.background = "";
      }
      const target = this._axisDropTarget;
      if (target) {
        this._onAxisDrop(group, target);
      }
      this._clearAxisDrag();
    };

    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
  }

  private _positionAxisTouchPreview(preview: HTMLElement, touch: Touch): void {
    preview.style.left = `${touch.clientX}px`;
    preview.style.top = `${touch.clientY - AXIS_TOUCH_PREVIEW_OFFSET_Y}px`;
  }

  private _touchDropTarget(graphRow: HTMLElement, x: number, y: number): "left" | "right" | undefined {
    const leftZone = graphRow.querySelector<HTMLElement>(".axis-labels--left");
    const rightZone = graphRow.querySelector<HTMLElement>(".axis-labels--right");

    if (leftZone && this._isTouchInsideAxisDropZone(leftZone, x, y)) {
      return "left";
    }
    if (rightZone && this._isTouchInsideAxisDropZone(rightZone, x, y)) {
      return "right";
    }

    return;
  }

  private _isTouchInsideAxisDropZone(zone: HTMLElement, x: number, y: number): boolean {
    const rect = zone.getBoundingClientRect();

    return (
      x >= rect.left - AXIS_TOUCH_DROP_X_PADDING &&
      x <= rect.right + AXIS_TOUCH_DROP_X_PADDING &&
      y >= rect.top &&
      y <= rect.bottom
    );
  }

  private _animateClipPaths(): void {
    const root = this.renderRoot;
    if (!root) return;

    root.querySelectorAll<SVGPolylineElement>("polyline[data-line-id]").forEach((poly) => {
      const lineId = poly.getAttribute("data-line-id");
      const lineDomKey = poly.getAttribute("data-line-dom-key") ?? lineId;
      const targetX = Number(poly.getAttribute("data-target-x"));
      if (!lineId || !lineDomKey || !Number.isFinite(targetX)) return;

      const prevX = this._prevClipX.get(lineDomKey) ?? 0;
      const safeId = this._safeLineDomId(lineDomKey);
      const rect = root.querySelector(`#rect-${safeId}`);

      if (rect instanceof SVGRectElement) {
        if (poly.getAttribute("data-animate-clip") !== "true") {
          rect.style.removeProperty("transition");
          rect.setAttribute("width", targetX.toString());
          this._prevClipX.set(lineDomKey, targetX);
          return;
        }

        // Force a stable starting state for the transition
        rect.style.setProperty("transition", "none");
        rect.setAttribute("width", prevX.toString());

        // Force reflow
        void rect.getBoundingClientRect();

        // Apply transition to new target width
        rect.style.setProperty("transition", "width 0.9s cubic-bezier(0.25, 0.1, 0.25, 1)");
        rect.setAttribute("width", targetX.toString());

        this._prevClipX.set(lineDomKey, targetX);
      }

      poly.removeAttribute("data-animate-clip");
    });
  }

  private _renderChartBody(): TemplateResult | typeof nothing {
    if (this._data.error) {
      this._queueGraphVisible(false);
      const isTimeout = /timed?\s*out/i.test(this._data.error);
      return html`<div class="error">${localize(this.hass, isTimeout ? "error_timeout" : "error")}</div>`;
    }

    if (!this._resolved || (this._resolved.series.length === 0 && this._selectedSourcesForDisplay().length === 0)) {
      this._queueGraphVisible(false);
      return nothing;
    }

    const chartData = this._chartData();
    const hasData = chartData.visibleSeries.some((s) => s.points.length > 0);
    const showTooltip = this._resolved.showTooltip;
    const groups = this._graphGroups(chartData);
    const gutters = this._graphAxisGutters(groups);
    const hasStructure = groups.length > 0;
    const showStructure = hasStructure && (hasData || this._data.loading);
    const zoomed = this._isViewRangeZoomed();
    this._queueGraphVisible(showStructure);
    this._suppressLineAnimation = this._wasLoading && !this._data.loading;
    const totalHeight = groups.reduce((h, g) => h + g.canvasHeight, 0);

    if (hasData && showTooltip) {
      const tooltipSeries: SyncedSeries[] = groups.flatMap((group) =>
        group.allSeries.map((s) => ({
          id: s.id,
          label: s.label,
          color: s.color,
          decimals: resolveDecimals(this.hass, s.entity, s.id.startsWith("attr:"), s.decimals),
          unit: s.unit,
        }))
      );

      this._tooltip.sync(
        tooltipSeries,
        this._data.series,
        this._hiddenSeriesIds,
        totalHeight,
        chartData.timeBounds,
        numberFormatLanguage(this.hass, this.language),
      );
    }

    return html`
      <div class="chart-surface">
        ${showStructure
          ? html`
              <div class="chart-graphs"
                ?zoomed=${zoomed}
                @pointermove=${showTooltip ? (e: PointerEvent) => this._tooltip.handlePointerMove(e) : nothing}
                @pointerleave=${showTooltip ? () => this._tooltip.handlePointerLeave() : nothing}
              >
                ${groups.map((g, index) => this._renderGraphGroup(g, index, gutters))}
                ${showTooltip ? this._tooltip.renderTooltip() : nothing}
              </div>`
          : this._data.loading
            ? nothing
          : html`<div class="empty">${localize(this.hass, "empty")}</div>`}
      </div>
    `;
  }

  private readonly _getEntityPickerItems = (): unknown[] =>
    entityPickerItems(this.hass);

  private readonly _getAdditionalEntityPickerItems = (search?: string): unknown[] => {
    if (!this.hass || !search?.trim()) return [];
    const pinnedIds = new Set(this._pickerEntities().map((e) => e.entity_id));
    const items = entityPickerItems(
      this.hass,
      Object.values(this.hass.states)
        .filter((entity): entity is HassEntity => entity !== undefined)
        .filter((entity) => !pinnedIds.has(entity.entity_id))
    );
    return filterEntityPickerItems(items, search);
  };

  private _renderEntityPickerUI(): TemplateResult | typeof nothing {
    if (
      !this._resolved?.showEntityPicker
      || !this._entityComponentsReady
      || !this._targetPickerLoadComplete
    ) return nothing;

    const entityActionsSource = this._entityActionsEntityId
      ? this._targetSources().find((source) => source.entityId === this._entityActionsEntityId)
      : undefined;

    return renderEntityPicker({
      hass: this.hass,
      menuOpen: this._attributeMenuOpen,
      entityPickerOpen: this._entityPickerOpen,
      selectedEntityId: this._selectedEntityId,
      path: this._path,
      selectedSources: this._selectedSources,
      targetSelection: this._selectedTargets,
      targetPickerReady: this._targetPickerReady,
      disableTargetPickerWhileLoading: true,
      targetEntityIds: this._targetEntityIds(),
      explicitTargetEntityIds: explicitTargetEntityIds(this._selectedTargets),
      draggingSourceId: this._draggingSourceId,
      resolved: this._activeResolvedConfig(),
      loading: this._data.loading,
      attributeSearch: this._attributeSearch,
      getItems: this._getEntityPickerItems,
      getAdditionalItems: this._getAdditionalEntityPickerItems,
      onEntityPickerOpened: () => this._onEntityPickerOpened(),
      onEntityPickerClosed: () => this._onEntityPickerClosed(),
      onEntitySelected: (entityId) => this._onEntitySelected(entityId),
      onTargetSelectionChanged: (value) => this._onTargetSelectionChanged(value),
      onEntityActionsOpen: (entityId, anchor, event) => this._openEntityActions(entityId, anchor, event),
      onEntityStateAdded: (entityId) => this._setExplicitTargetEntity(entityId, true, false),
      onEntityStateRemoved: (entityId) => this._setExplicitTargetEntity(entityId, false, false),
      onAttributeSearchChanged: (value) => { this._attributeSearch = value; },
      onSourceAdded: (source) => this._addSource(source),
      onSourceRemoved: (sourceId) => this._removeSource(sourceId),
      onSourceDragStart: (sourceId, event) => this._onSourceDragStart(sourceId, event),
      onSourceDragOver: (sourceId, event) => this._onSourceDragOver(sourceId, event),
      onSourceDragEnd: () => this._onSourceDragEnd(),
      onSourceDrop: (sourceId, event) => this._onSourceDrop(sourceId, event),
      sourceSettingsSourceId: this._sourceSettingsSourceId,
      sourceSettingsUnit: this._sourceSettingsSource()?.unit,
      sourceSettingsGroup: this._sourceSettingsSource() ? sourceGroup(this._sourceSettingsSource()!) : undefined,
      sourceSettingsNumeric: this._sourceSettingsSource()?.valueType === "number",
      sourceSettingsDecimals: this._sourceSettingsSource()?.decimals,
      entityActionsEntityId: this._entityActionsEntityId,
      onEntityActionsClose: () => this._closeEntityActions(),
      onEntityAttributesSelect: () => this._selectAttributesFromEntityActions(),
      entityActionsDecimals: this._entityActionsEntityId ? this._targetSettings[this._entityActionsEntityId]?.decimals : undefined,
      entityActionsUnit: entityActionsSource?.unit,
      entityActionsGroup: entityActionsSource ? sourceGroup(entityActionsSource) : undefined,
      ...(this._activeResolvedSeries().some((source) => source.id === `state:${this._entityActionsEntityId}`)
        ? {}
        : {
            onEntityDecimalsChanged: (entityId: string, value: string) => this._updateTargetSettings(entityId, { decimals: parseDecimals(value) }),
            onEntityUnitChanged: (entityId: string, value: string) => this._updateTargetSettings(entityId, { unit: value.trim() || undefined }),
            onEntityGroupChanged: (entityId: string, value: string) => this._updateTargetSettings(entityId, { group: value.trim() || undefined }),
          }),
      onSourceSettingsOpen: (source) => this._openSourceSettings(source),
      onSourceSettingsClose: () => { this._sourceSettingsSourceId = undefined; },
      onSourceSettingsDecimalsChanged: (value) => this._updateSourceSettings({ decimals: parseDecimals(value) }),
      onSourceSettingsUnitChanged: (value) => {
        const unit = value.trim();
        this._updateSourceSettings({ unit: unit || undefined });
      },
      onSourceSettingsGroupChanged: (value) => {
        const group = value.trim();
        this._updateSourceSettings({ group: group || undefined, scaleGroup: undefined });
      },
      onBreadcrumbClick: (path) => { this._path = path; },
      onCloseMenu: () => this._closeAttributeMenu(),
    });
  }

  private _rangePercent(date: Date | undefined, fallback: Date): number {
    const start = this._resolved?.startDate.getTime() ?? this._effectiveStartDate().getTime();
    const end = this._rangeExtendsFuture()
      ? this._effectiveEndDate().getTime()
      : this._resolved?.endDate.getTime() ?? this._effectiveEndDate().getTime();
    const span = Math.max(end - start, 1);
    const value = date?.getTime() ?? fallback.getTime();

    return Math.round(((value - start) / span) * 1000);
  }

  private _loadedRangeMs(): { start: number; end: number; span: number } {
    const start = this._resolved?.startDate.getTime() ?? this._effectiveStartDate().getTime();
    const rawEnd = this._rangeExtendsFuture()
      ? this._effectiveEndDate().getTime()
      : this._resolved?.endDate.getTime() ?? this._effectiveEndDate().getTime();
    const end = Math.max(rawEnd, start + 1);

    return { start, end, span: end - start };
  }

  private _isViewRangeZoomed(): boolean {
    const loaded = this._loadedRangeMs();
    const view = this._effectiveViewRange();

    return view.end.getTime() - view.start.getTime() < loaded.span - 1;
  }

  private _zoomGraphViewAt(
    anchorPercent: number,
    factor: number,
    width: number,
    startMs?: number,
    endMs?: number,
    minFactor = 0.25,
    maxFactor = 4
  ): void {
    const current = this._effectiveViewRange();
    const viewStart = startMs ?? current.start.getTime();
    const viewEnd = endMs ?? current.end.getTime();
    const viewSpan = Math.max(1, viewEnd - viewStart);
    const nextSpan = Math.max(1, viewSpan * Math.min(maxFactor, Math.max(minFactor, factor)));
    const clampedAnchor = Math.max(0, Math.min(1, anchorPercent));
    const anchorTime = viewStart + clampedAnchor * viewSpan;
    const nextStart = anchorTime - clampedAnchor * nextSpan;

    this._setViewRangeMs(nextStart, nextStart + nextSpan, width);
  }

  private _panGraphView(deltaPx: number, width: number, startMs: number, endMs: number): void {
    if (width <= 0) return;

    const viewSpan = Math.max(1, endMs - startMs);
    const nextStart = startMs - (deltaPx / width) * viewSpan;

    this._setViewRangeMs(nextStart, nextStart + viewSpan, width);
  }

  private _wheelDeltaPx(event: WheelEvent): number {
    if (event.deltaMode === 1) return event.deltaY * 16;
    if (event.deltaMode === 2) return event.deltaY * window.innerHeight;
    return event.deltaY;
  }

  private _isTrackpadPinchWheel(event: WheelEvent): boolean {
    return event.deltaMode === 0 && Math.abs(event.deltaY) < GRAPH_TRACKPAD_PINCH_DELTA_MAX_PX;
  }

  private _onGraphWheel(event: WheelEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;

    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) return;

    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;

    event.preventDefault();
    event.stopPropagation();

    const anchorPercent = (event.clientX - rect.left) / rect.width;
    const trackpadPinch = this._isTrackpadPinchWheel(event);
    const sensitivity = trackpadPinch
      ? GRAPH_TRACKPAD_PINCH_ZOOM_SENSITIVITY
      : GRAPH_WHEEL_ZOOM_SENSITIVITY;
    const factor = Math.exp(this._wheelDeltaPx(event) * sensitivity);

    this._zoomGraphViewAt(
      anchorPercent,
      factor,
      rect.width,
      undefined,
      undefined,
      trackpadPinch ? GRAPH_TRACKPAD_PINCH_MIN_FACTOR : undefined,
      trackpadPinch ? GRAPH_TRACKPAD_PINCH_MAX_FACTOR : undefined
    );
  }

  private _onGraphPointerDown(event: PointerEvent): void {
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) return;

    if (event.pointerType === "mouse") {
      if (event.button !== 0 || !this._isViewRangeZoomed()) return;

      const rect = target.getBoundingClientRect();
      if (rect.width <= 0) return;

      const view = this._effectiveViewRange();
      this._graphMouseDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startViewStart: view.start.getTime(),
        startViewEnd: view.end.getTime(),
        width: rect.width,
        active: false,
        target
      };
      target.setPointerCapture(event.pointerId);
      return;
    }

    if (event.pointerType !== "touch") return;

    this._graphTouchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this._graphTouchPointers.size === 2) {
      for (const pointerId of this._graphTouchPointers.keys()) {
        target.setPointerCapture(pointerId);
      }
      this._startGraphTouchGesture(target);
    }
  }

  private _onGraphPointerMove(event: PointerEvent): void {
    if (event.pointerType === "mouse" && this._graphMouseDrag?.pointerId === event.pointerId) {
      this._moveGraphMouseDrag(event);
      return;
    }

    if (event.pointerType !== "touch" || !this._graphTouchPointers.has(event.pointerId)) return;

    this._graphTouchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this._moveGraphTouchGesture(event);
  }

  private _onGraphPointerEnd(event: PointerEvent): void {
    if (this._graphMouseDrag?.pointerId === event.pointerId) {
      this._endGraphMouseDrag(event.pointerId);
    }

    if (event.pointerType !== "touch") return;

    this._graphTouchPointers.delete(event.pointerId);
    if (this._graphTouchPointers.size < 2) {
      this._endGraphTouchGesture();
    }
  }

  private _moveGraphMouseDrag(event: PointerEvent): void {
    const drag = this._graphMouseDrag;
    if (!drag) return;

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;

    if (!drag.active) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < GRAPH_MOUSE_PAN_THRESHOLD_PX) return;
      if (Math.abs(deltaY) > Math.abs(deltaX)) {
        this._endGraphMouseDrag(event.pointerId);
        return;
      }

      drag.active = true;
      drag.target.toggleAttribute("graph-dragging", true);
      this._tooltip.handlePointerLeave();
    }

    event.preventDefault();
    event.stopPropagation();
    this._panGraphView(deltaX, drag.width, drag.startViewStart, drag.startViewEnd);
  }

  private _endGraphMouseDrag(pointerId: number): void {
    const drag = this._graphMouseDrag;
    if (!drag) return;

    drag.target.toggleAttribute("graph-dragging", false);
    if (drag.target.hasPointerCapture(pointerId)) {
      drag.target.releasePointerCapture(pointerId);
    }
    this._graphMouseDrag = undefined;
  }

  private _startGraphTouchGesture(target: HTMLElement): void {
    const pair = this._graphTouchPair();
    if (!pair) return;

    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;

    const [first, second] = pair;
    const centerX = (first.x + second.x) / 2;
    const centerY = (first.y + second.y) / 2;
    const view = this._effectiveViewRange();

    this._graphTouchGesture = {
      mode: "pending",
      startCenterX: centerX,
      startCenterY: centerY,
      startDistanceX: Math.abs(first.x - second.x),
      startDistanceY: Math.abs(first.y - second.y),
      startViewStart: view.start.getTime(),
      startViewEnd: view.end.getTime(),
      width: rect.width,
      anchorPercent: (centerX - rect.left) / rect.width,
      target
    };
  }

  private _moveGraphTouchGesture(event: PointerEvent): void {
    const gesture = this._graphTouchGesture;
    const pair = this._graphTouchPair();
    if (!gesture || !pair) return;

    const [first, second] = pair;
    const centerX = (first.x + second.x) / 2;
    const centerY = (first.y + second.y) / 2;
    const distanceX = Math.abs(first.x - second.x);
    const distanceY = Math.abs(first.y - second.y);
    const pinchDeltaX = Math.abs(distanceX - gesture.startDistanceX);
    const panDeltaX = Math.abs(centerX - gesture.startCenterX);
    const verticalDelta = Math.max(
      Math.abs(centerY - gesture.startCenterY),
      Math.abs(distanceY - gesture.startDistanceY)
    );

    if (gesture.mode === "pending") {
      const horizontalDelta = Math.max(pinchDeltaX, panDeltaX);
      const totalDelta = Math.max(horizontalDelta, verticalDelta);
      const pinchDistance = Math.max(distanceX, gesture.startDistanceX);
      const canPinch = pinchDistance >= GRAPH_TOUCH_PINCH_MIN_DISTANCE_PX;

      if (totalDelta < GRAPH_TOUCH_GESTURE_THRESHOLD_PX) return;

      if (verticalDelta > horizontalDelta * GRAPH_TOUCH_VERTICAL_BIAS) {
        gesture.mode = "scroll";
        return;
      }

      if (canPinch && pinchDeltaX >= GRAPH_TOUCH_GESTURE_THRESHOLD_PX && pinchDeltaX >= panDeltaX * 1.35) {
        gesture.mode = "pinch";
      } else {
        gesture.mode = "scroll";
        return;
      }

      this._tooltip.handlePointerLeave();
    }

    if (gesture.mode === "scroll") return;

    event.preventDefault();
    event.stopPropagation();

    if (gesture.mode === "pinch") {
      const currentDistanceX = Math.max(1, distanceX);
      const distanceDeltaRatio = (currentDistanceX - gesture.startDistanceX) / gesture.width;
      this._zoomGraphViewAt(
        gesture.anchorPercent,
        Math.exp(-distanceDeltaRatio * GRAPH_TOUCH_PINCH_DELTA_SENSITIVITY),
        gesture.width,
        gesture.startViewStart,
        gesture.startViewEnd,
        GRAPH_TOUCH_PINCH_MIN_FACTOR,
        GRAPH_TOUCH_PINCH_MAX_FACTOR
      );
      return;
    }

  }

  private _graphTouchPair(): [GraphPointerState, GraphPointerState] | undefined {
    const pointers = Array.from(this._graphTouchPointers.values());
    if (pointers.length < 2) return undefined;

    return [pointers[0], pointers[1]];
  }

  private _endGraphTouchGesture(): void {
    this._graphTouchGesture?.target.toggleAttribute("graph-dragging", false);
    this._graphTouchGesture = undefined;
    this._graphTouchPointers.clear();
  }

  private _resetGraphGestureState(): void {
    this._graphMouseDrag?.target.toggleAttribute("graph-dragging", false);
    this._graphTouchGesture?.target.toggleAttribute("graph-dragging", false);
    this._graphMouseDrag = undefined;
    this._graphTouchGesture = undefined;
    this._graphTouchPointers.clear();
  }

  private _rangeSliderTrackWidthPx(source?: Element | null): number | undefined {
    const stack = (
      source?.closest(".range-slider-stack")
      ?? this.renderRoot.querySelector(".range-slider-stack")
    ) as HTMLElement | null | undefined;
    const width = stack?.getBoundingClientRect().width ?? 0;

    return width > 0 ? width : undefined;
  }

  private _minViewRangeGapPx(): number {
    return window.matchMedia?.("(hover: none) and (pointer: coarse)").matches
      ? MIN_TOUCH_VIEW_RANGE_GAP_PX
      : MIN_VIEW_RANGE_GAP_PX;
  }

  private _rangeThumbHalfWidthPx(): number {
    return (window.matchMedia?.("(hover: none) and (pointer: coarse)").matches
      ? RANGE_TOUCH_THUMB_WIDTH_PX
      : RANGE_THUMB_WIDTH_PX) / 2;
  }

  private _rangeThumbHitWidthPx(): number {
    return window.matchMedia?.("(hover: none) and (pointer: coarse)").matches
      ? RANGE_TOUCH_THUMB_HIT_PX
      : RANGE_THUMB_OUTER_HIT_PX;
  }

  private _minViewSpanMs(trackWidthPx = this._rangeSliderTrackWidthPx()): number {
    const { span } = this._loadedRangeMs();
    const minGapPx = this._minViewRangeGapPx();
    const readableTrackWidth = Math.max(trackWidthPx ?? MIN_VIEW_RANGE_FALLBACK_TRACK_PX, minGapPx);
    const sliderReadableSpan = Math.ceil((span * minGapPx) / readableTrackWidth);
    const timeReadableSpan = Math.min(60_000, Math.max(1, Math.floor(span / 1000)));

    return Math.min(span, Math.max(1, sliderReadableSpan, timeReadableSpan));
  }

  private _minViewRangeStep(trackWidthPx?: number): number {
    const loaded = this._loadedRangeMs();

    return Math.max(1, Math.ceil((this._minViewSpanMs(trackWidthPx) / loaded.span) * RANGE_SLIDER_STEPS));
  }

  private _percentFromRangePointer(event: PointerEvent, rect: DOMRect): number {
    return Math.round((Math.max(0, Math.min(rect.width, event.clientX - rect.left)) / rect.width) * RANGE_SLIDER_STEPS);
  }

  private _setViewRangeMs(startMs: number, endMs: number, trackWidthPx?: number): void {
    const loaded = this._loadedRangeMs();
    const minSpan = this._minViewSpanMs(trackWidthPx);
    const requestedSpan = Math.max(endMs - startMs, minSpan);
    const span = Math.min(requestedSpan, loaded.span);
    const start = Math.min(Math.max(startMs, loaded.start), loaded.end - span);
    const end = start + span;

    this._viewStart = new Date(start);
    this._viewEnd = new Date(end);

    this.dispatchEvent(
      new CustomEvent("view-range-changed", {
        detail: { start: this._viewStart, end: this._viewEnd },
        bubbles: true,
        composed: true
      })
    );
  }

  private _dateFromRangePercent(percent: number): Date {
    const start = this._resolved?.startDate.getTime() ?? this._effectiveStartDate().getTime();
    const end = this._rangeExtendsFuture()
      ? this._effectiveEndDate().getTime()
      : this._resolved?.endDate.getTime() ?? this._effectiveEndDate().getTime();

    return new Date(start + (Math.max(0, Math.min(RANGE_SLIDER_STEPS, percent)) / RANGE_SLIDER_STEPS) * (end - start));
  }

  private _formatRangeDate(date: Date): string {
    return date.toLocaleString(this._resolved?.language ?? undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  private _setViewRangePartPercent(part: "start" | "end", nextPercent: number, trackWidthPx?: number, input?: HTMLInputElement): void {
    const current = this._effectiveViewRange();
    const currentStartPercent = this._rangePercent(current.start, current.start);
    const currentEndPercent = this._rangePercent(current.end, current.end);
    const minStep = this._minViewRangeStep(trackWidthPx);
    let clampedPercent: number;

    if (part === "start") {
      clampedPercent = Math.min(Math.max(nextPercent, 0), currentEndPercent - minStep);
      if (input) input.value = String(clampedPercent);
      this._setViewRangeMs(this._dateFromRangePercent(clampedPercent).getTime(), current.end.getTime(), trackWidthPx);
    } else {
      clampedPercent = Math.max(Math.min(nextPercent, RANGE_SLIDER_STEPS), currentStartPercent + minStep);
      if (input) input.value = String(clampedPercent);
      this._setViewRangeMs(current.start.getTime(), this._dateFromRangePercent(clampedPercent).getTime(), trackWidthPx);
    }
  }

  private _setViewRangePart(part: "start" | "end", event: Event): void {
    const input = event.currentTarget as HTMLInputElement;

    this._setViewRangePartPercent(part, Number(input.value), this._rangeSliderTrackWidthPx(input), input);
  }

  private _startRangeSelectionDrag(event: PointerEvent, stack: HTMLElement, selection: HTMLElement): void {
    const rect = stack.getBoundingClientRect();
    if (rect.width <= 0) return;

    const loaded = this._loadedRangeMs();
    const current = this._effectiveViewRange();
    const viewStart = current.start.getTime();
    const viewSpan = current.end.getTime() - viewStart;
    if (viewSpan >= loaded.span - 1) return;

    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    stack.setPointerCapture(event.pointerId);
    selection.toggleAttribute("dragging", true);

    const move = (moveEvent: PointerEvent): void => {
      moveEvent.preventDefault();
      const delta = ((moveEvent.clientX - startX) / rect.width) * loaded.span;
      const nextStart = Math.min(Math.max(viewStart + delta, loaded.start), loaded.end - viewSpan);

      this._setViewRangeMs(nextStart, nextStart + viewSpan);
    };
    const cleanup = (): void => {
      selection.toggleAttribute("dragging", false);
      stack.removeEventListener("pointermove", move);
      stack.removeEventListener("pointerup", cleanup);
      stack.removeEventListener("pointercancel", cleanup);
    };

    stack.addEventListener("pointermove", move);
    stack.addEventListener("pointerup", cleanup);
    stack.addEventListener("pointercancel", cleanup);
  }

  private _startRangeThumbDrag(event: PointerEvent, stack: HTMLElement, part: "start" | "end", initialPercent: number): void {
    event.preventDefault();
    event.stopPropagation();

    const trackWidthPx = this._rangeSliderTrackWidthPx(stack);
    const update = (pointerEvent: PointerEvent): void => {
      const rect = stack.getBoundingClientRect();

      if (rect.width > 0) this._setViewRangePartPercent(part, this._percentFromRangePointer(pointerEvent, rect), rect.width);
    };
    const move = (moveEvent: PointerEvent): void => {
      moveEvent.preventDefault();
      update(moveEvent);
    };
    const cleanup = (): void => {
      stack.removeEventListener("pointermove", move);
      stack.removeEventListener("pointerup", cleanup);
      stack.removeEventListener("pointercancel", cleanup);
    };

    stack.setPointerCapture(event.pointerId);
    this._setViewRangePartPercent(part, initialPercent, trackWidthPx);
    stack.addEventListener("pointermove", move);
    stack.addEventListener("pointerup", cleanup);
    stack.addEventListener("pointercancel", cleanup);
  }

  private _onRangeSliderStackPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;

    const stack = event.currentTarget as HTMLElement;
    const selection = stack.querySelector(".range-selection-hit");
    if (!(selection instanceof HTMLElement)) return;

    const rect = stack.getBoundingClientRect();
    if (rect.width <= 0) return;

    const current = this._effectiveViewRange();
    const startPercent = this._rangePercent(current.start, current.start);
    const endPercent = this._rangePercent(current.end, current.end);
    const startX = (startPercent / RANGE_SLIDER_STEPS) * rect.width;
    const endX = (endPercent / RANGE_SLIDER_STEPS) * rect.width;
    const pointerX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const pointerPercent = this._percentFromRangePointer(event, rect);

    const innerHit = this._rangeThumbHalfWidthPx();
    const outerHit = this._rangeThumbHitWidthPx();
    const startAtTrackEdge = startX <= outerHit;
    const endAtTrackEdge = endX >= rect.width - outerHit;
    const startHitStartX = Math.max(0, startX - outerHit);
    const startHitEndX = Math.min(rect.width, startX + (startAtTrackEdge ? outerHit : innerHit));
    const endHitStartX = Math.max(0, endX - (endAtTrackEdge ? outerHit : innerHit));
    const endHitEndX = Math.min(rect.width, endX + outerHit);
    const pointerInsideRange = pointerX >= startX && pointerX <= endX;
    const pointerInsideRangeDragGap = pointerX > startHitEndX && pointerX < endHitStartX;
    const overlappingHandlesInsideRange = startHitEndX >= endHitStartX && pointerInsideRange;

    if (pointerInsideRangeDragGap || overlappingHandlesInsideRange) {
      this._startRangeSelectionDrag(event, stack, selection);
      return;
    }

    const part = pointerX >= startHitStartX && pointerX <= startHitEndX
      ? "start"
      : pointerX >= endHitStartX && pointerX <= endHitEndX
        ? "end"
        : Math.abs(pointerX - startX) <= Math.abs(pointerX - endX)
          ? "start"
          : "end";

    this._startRangeThumbDrag(event, stack, part, pointerPercent);
  }

  private _resetViewRange(): void {
    if (!this._resolved) return;

    this._viewStart = this._resolved.startDate;
    this._viewEnd = this._rangeExtendsFuture() ? this._effectiveEndDate() : this._resolved.endDate;

    this.dispatchEvent(
      new CustomEvent("view-range-changed", {
        detail: { start: this._viewStart, end: this._viewEnd },
        bubbles: true,
        composed: true
      })
    );
  }

  private _setRuntimeLineMode(mode: BetterHistoryLineMode): void {
    this._runtimeLineMode = mode;
  }

  private _exportData(): void {
    const viewRange = this._effectiveViewRange();
    const series = this._buildRenderSeries()
      .filter((item) => !this._hiddenSeriesIds.includes(item.id))
      .map((item) => ({
        id: item.id,
        entityId: item.id.startsWith("attr:") ? item.id.slice(5).split(":")[0] : item.id.replace(/^state:/, ""),
        attribute: item.id.startsWith("attr:") ? item.id.slice(5).split(":").slice(1).join(":") : undefined,
        label: item.label,
        unit: item.unit,
        decimals: resolveDecimals(this.hass, item.entity, item.id.startsWith("attr:"), item.decimals),
        valueType: item.valueType,
        lineMode: item.lineMode,
        showPoints: item.showPoints,
        pointRadius: item.pointRadius,
        scalePreference: item.scalePreference,
        color: item.color,
        points: item.points
          .filter((point) => point.time >= viewRange.start.getTime() && point.time <= viewRange.end.getTime())
          .map((point) => ({
            timestamp: new Date(point.time).toISOString(),
            value: point.value
          }))
      }));
    const payload = {
      format: "ha-better-history-series-v1",
      exportedAt: new Date().toISOString(),
      loadedRange: {
        start: this._resolved?.startDate.toISOString(),
        end: (this._rangeExtendsFuture() ? this._effectiveEndDate() : this._resolved?.endDate)?.toISOString()
      },
      viewRange: {
        start: viewRange.start.toISOString(),
        end: viewRange.end.toISOString()
      },
      series
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");

    anchor.href = url;
    anchor.download = `ha-better-history-${stamp}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  private _importData(): void {
    const input = document.createElement("input");

    input.type = "file";
    input.accept = "application/json,.json";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;

      file.text()
        .then((content) => this._applyImportedData(JSON.parse(content) as unknown))
        .catch(() => this._data.setError("Invalid import file"));
    }, { once: true });
    input.click();
  }

  private _applyImportedData(payload: unknown): void {
    if (!this._isExportPayload(payload)) {
      this._data.setError("Unsupported import format");
      return;
    }

    const imported = this._parseImportedSeries(payload.series ?? []);
    if (!imported) {
      this._data.setError("Invalid import data");
      return;
    }

    const viewStart = this._parseDate(payload.viewRange?.start);
    const viewEnd = this._parseDate(payload.viewRange?.end);
    const loadedStart = this._parseDate(payload.loadedRange?.start) ?? viewStart;
    const loadedEnd = this._parseDate(payload.loadedRange?.end) ?? viewEnd;

    if (!viewStart || !viewEnd || !loadedStart || !loadedEnd || loadedStart.getTime() >= loadedEnd.getTime()) {
      this._data.setError("Invalid import range");
      return;
    }

    this._importedSeriesMeta = imported.meta;
    this._importedDataActive = true;
    this._importedSources = imported.series.map((item) => item.source);
    this._targetSettings = {};
    this._selectedSources = [];
    this._selectedTargets = {};
    this._removedConfigSourceIds = [];
    this._rangeStart = loadedStart;
    this._rangeEnd = loadedEnd;
    this._viewStart = viewStart;
    this._viewEnd = viewEnd;
    this._hiddenSeriesIds = [];
    this._prevClipX.clear();
    this._chartRenderCache = undefined;
    this._graphGroupRenderCache = undefined;

    const sourceLoadSignature = sourceSetLoadSignature(this._importedSources);
    this._lastFetchKey = `${sourceLoadSignature}|${loadedStart.getTime()}|${loadedEnd.getTime()}`;
    this._lastFetchSources = [...this._importedSources];
    this._data.setImportedSeries(imported.series, loadedStart, loadedEnd);

    this.dispatchEvent(
      new CustomEvent("data-imported", {
        detail: { start: loadedStart, end: loadedEnd, seriesCount: imported.series.length },
        bubbles: true,
        composed: true
      })
    );
  }

  private _isExportPayload(payload: unknown): payload is BetterHistorySeriesExportV1 {
    return typeof payload === "object"
      && payload !== null
      && (payload as BetterHistorySeriesExportV1).format === "ha-better-history-series-v1";
  }

  private _parseImportedSeries(items: unknown[]): { series: HistorySeries[]; meta: Map<string, ImportedSeriesMeta> } | undefined {
    const series: HistorySeries[] = [];
    const meta = new Map<string, ImportedSeriesMeta>();

    for (const item of items) {
      if (typeof item !== "object" || item === null) return undefined;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "string" && record.id.trim() !== "" ? record.id : undefined;
      const entityId = typeof record.entityId === "string" && record.entityId.trim() !== "" ? record.entityId : undefined;
      const label = typeof record.label === "string" && record.label.trim() !== "" ? record.label : id;
      const valueType = record.valueType === "number" || record.valueType === "boolean" || record.valueType === "string" ? record.valueType : undefined;
      const points = Array.isArray(record.points) ? record.points : undefined;

      if (!id || !entityId || !label || !valueType || !points) return undefined;

      const attribute = typeof record.attribute === "string" && record.attribute.trim() !== "" ? record.attribute : undefined;
      const source: HistorySource = {
        id,
        kind: attribute ? "entity_attribute" : "entity_state",
        entityId,
        label,
        path: attribute?.split("."),
        valueType,
        unit: typeof record.unit === "string" ? record.unit : undefined,
        decimals: normalizeDecimals(record.decimals),
        scalePreference: record.scalePreference === "primary" || record.scalePreference === "secondary" ? record.scalePreference : "auto"
      };
      const parsedPoints = points
        .map((point) => this._parseImportedPoint(point, valueType))
        .filter((point): point is NonNullable<ReturnType<typeof this._parseImportedPoint>> => point !== undefined)
        .sort((left, right) => left.time - right.time);

      series.push({ source, points: parsedPoints });
      meta.set(id, {
        color: typeof record.color === "string" && record.color.trim() !== "" ? record.color : undefined,
        lineMode: record.lineMode === "line" || record.lineMode === "column" || record.lineMode === "stair" ? record.lineMode : undefined,
        scalePreference: record.scalePreference === "primary" || record.scalePreference === "secondary" ? record.scalePreference : undefined,
        showPoints: record.showPoints === true,
        pointRadius: normalizePointRadius(record.pointRadius)
      });
    }

    return { series, meta };
  }

  private _parseImportedPoint(point: unknown, valueType: HistorySource["valueType"]): HistorySeries["points"][number] | undefined {
    if (typeof point !== "object" || point === null) return undefined;
    const record = point as Record<string, unknown>;
    const time = Date.parse(String(record.timestamp ?? ""));
    const value = record.value;

    if (!Number.isFinite(time)) return undefined;
    if (valueType === "number" && typeof value === "number" && Number.isFinite(value)) return { time, value };
    if (valueType === "boolean" && typeof value === "boolean") return { time, value };
    if (valueType === "string" && typeof value === "string") return { time, value };

    return undefined;
  }

  private _parseDate(value: unknown): Date | undefined {
    if (typeof value !== "string") return undefined;
    const time = Date.parse(value);

    return Number.isFinite(time) ? new Date(time) : undefined;
  }

  private _renderToolsPanel(): TemplateResult | typeof nothing {
    if (!this.toolsOpen || !this._resolved || this._lastGraphVisible === false) return nothing;

    const viewRange = this._effectiveViewRange();
    const startPercent = this._rangePercent(viewRange.start, this._resolved.startDate);
    const endPercent = this._rangePercent(viewRange.end, this._resolved.endDate);
    const currentMode = this._defaultLineMode();
    const showRangeSelector = this._showTimeRangeSelector();
    const showLineModeButtons = this._showLineModeButtons();
    const showExportButton = this._showExportButton();
    const showImportButton = this._showImportButton();

    if (!showRangeSelector && !showLineModeButtons && !showExportButton && !showImportButton) return nothing;

    return html`
      <div class="tools-panel">
        <div class="tool-range">
          <div class="tool-range-row">
            ${showRangeSelector
              ? html`
                <div class="tool-range-control">
                  <div class="range-values">
                    <span>${this._formatRangeDate(viewRange.start)}</span>
                    <span>${this._formatRangeDate(viewRange.end)}</span>
                  </div>
                  <div
                    class="range-slider-stack"
                    @pointerdown=${(event: PointerEvent) => this._onRangeSliderStackPointerDown(event)}
                  >
                    <div
                      class="range-selection"
                      style="left:${startPercent / 10}%;right:${100 - endPercent / 10}%;"
                    ></div>
                    <div
                      class="range-selection-hit"
                      style="left:${startPercent / 10}%;right:${100 - endPercent / 10}%;"
                    ></div>
                    <input class="range-slider" type="range" min="0" max="1000" .value=${String(startPercent)} @input=${(event: Event) => this._setViewRangePart("start", event)} />
                    <input class="range-slider" type="range" min="0" max="1000" .value=${String(endPercent)} @input=${(event: Event) => this._setViewRangePart("end", event)} />
                  </div>
                </div>
                <button
                  class="tool-action-button tool-reset-button"
                  title=${localize(this.hass, "reset_zoom")}
                  aria-label=${localize(this.hass, "reset_zoom")}
                  @click=${() => this._resetViewRange()}
                >
                  <ha-icon .icon=${"mdi:restore"}></ha-icon>
                </button>
              `
              : nothing}
            <div class="tool-actions">
              ${showLineModeButtons ? html`
                <div class="mode-switch" role="group" aria-label=${localize(this.hass, "line_mode")}>
                  ${[
                    ["stair", "mdi:stairs", "mode_stair"],
                    ["line", "mdi:chart-line", "mode_line"],
                    ["column", "mdi:chart-bar", "mode_column"]
                  ].map(([mode, icon, label]) => html`
                    <button
                      class="mode-button"
                      ?active=${currentMode === mode}
                      title=${localize(this.hass, label)}
                      @click=${() => this._setRuntimeLineMode(mode as BetterHistoryLineMode)}
                    >
                      <ha-icon .icon=${icon}></ha-icon>
                    </button>
                  `)}
                </div>
              ` : nothing}
              ${showExportButton
                ? html`
                  <button
                    class="tool-action-button"
                    title=${localize(this.hass, "export_data")}
                    aria-label=${localize(this.hass, "export_data")}
                    @click=${() => this._exportData()}
                  >
                    <ha-icon .icon=${"mdi:download"}></ha-icon>
                  </button>
                `
                : nothing}
              ${showImportButton
                ? html`
                  <button
                    class="tool-action-button"
                    title=${localize(this.hass, "import_data")}
                    aria-label=${localize(this.hass, "import_data")}
                    ?disabled=${this._hasForcedConfigSeries()}
                    @click=${() => this._importData()}
                  >
                    <ha-icon .icon=${"mdi:upload"}></ha-icon>
                  </button>
                `
                : nothing}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _queueGraphVisible(visible: boolean): void {
    this._pendingGraphVisible = visible;
  }

  private _emitGraphVisibilityState(): void {
    const visible = this._pendingGraphVisible;
    if (visible === undefined || this._lastGraphVisible === visible) return;

    this._lastGraphVisible = visible;
    this.dispatchEvent(
      new CustomEvent("graph-visibility-changed", {
        detail: { visible },
        bubbles: true,
        composed: true
      })
    );
    this.requestUpdate();
  }

  render(): TemplateResult {
    const width = this._resolved?.width ?? "100%";
    const backgroundColor = this._resolved?.backgroundColor ?? "transparent";
    const title = this._resolved?.title?.trim();
    const titleStyle = [
      this._resolved?.titleFontFamily ? `font-family:${this._resolved.titleFontFamily};` : "",
      this._resolved?.titleFontSize ? `font-size:${this._resolved.titleFontSize};` : "",
      this._resolved?.titleColor ? `color:${this._resolved.titleColor};` : ""
    ].join("");
    const hasVisibleControls = this._hasVisibleControls();
    const showSurfaceHeader = hasVisibleControls || (this.toolsOpen && this._lastGraphVisible !== false);

    return html`
      <div class="root" style="width:${width};background:${backgroundColor};">
        ${title ? html`<div class="graph-title" style=${titleStyle}>${title}</div>` : nothing}
        <div class="chart-layout">
          ${showSurfaceHeader
            ? html`<div class="surface-header">
                ${hasVisibleControls
                  ? html`<div class="controls-bar">
                      ${this._renderDatePicker()}
                      ${this._renderEntityPickerUI()}
                    </div>`
                  : nothing}
                ${this._renderToolsPanel()}
              </div>`
            : nothing}
          <div class="chart-area">
            ${this._renderChartBody()}
          </div>
        </div>
      </div>
      <span class="axis-touch-drag-preview"></span>
    `;
  }

  private _toggleSeries(id: string): void {
    const nowHidden = !this._hiddenSeriesIds.includes(id);

    this._hiddenSeriesIds = nowHidden
      ? [...this._hiddenSeriesIds, id]
      : this._hiddenSeriesIds.filter((h) => h !== id);

    this.dispatchEvent(
      new CustomEvent("series-toggled", {
        detail: { id, hidden: nowHidden },
        bubbles: true,
        composed: true
      })
    );
  }

  private _hasVisibleControls(): boolean {
    return this.showControls
      && (
        (this._resolved?.showDatePicker === true && this._datePickerReady)
        || (this._resolved?.showEntityPicker === true && this._entityComponentsReady)
      );
  }

  private _renderDatePicker(): TemplateResult | typeof nothing {
    if (!this._resolved?.showDatePicker || !this._datePickerReady) return nothing;

    return renderDatePicker({
      hass: this.hass,
      startDate: this._resolved.startDate,
      endDate: this._resolved.endDate,
      onChange: (startDate, endDate) => this._onDateRangeChanged(startDate, endDate),
      onOpen: () => this._onDatePickerOpened(),
      onClose: () => this._onDatePickerClosed()
    });
  }

  private _positionEntityMenu(): void {
    const trigger = this.renderRoot?.querySelector(".target-picker, .entity-trigger") as HTMLElement | null;
    const menu = this.renderRoot?.querySelector(".entity-menu") as HTMLElement | null;
    if (!trigger || !menu) return;

    menu.style.top = "0";
    menu.style.left = "0";
    menu.style.right = "";
    menu.style.width = "";
    menu.style.maxHeight = "";
    // originRect: viewport position of the menu when CSS left=0,top=0.
    // Inside a CSS-transformed ancestor (e.g. HA dialog), fixed coordinates are
    // relative to that ancestor, not the viewport. We convert at the end:
    //   css_x = viewport_x - originRect.left
    const originRect = menu.getBoundingClientRect();

    const triggerRect = trigger.getBoundingClientRect();
    const hostRect = this.getBoundingClientRect();
    const margin = 8;
    const gap = 6;

    // All boundary calculations stay in viewport coordinates.
    const leftBoundaryVp = hostRect.left + margin;
    const rightBoundaryVp = hostRect.right - margin;
    const availableWidth = rightBoundaryVp - leftBoundaryVp;
    const menuWidth = Math.min(420, availableWidth);
    menu.style.width = `${menuWidth}px`;

    let leftVp: number;
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      leftVp = triggerRect.left;
      leftVp = Math.min(leftVp, rightBoundaryVp - menuWidth);
      leftVp = Math.max(leftVp, leftBoundaryVp);
    } else {
      leftVp = leftBoundaryVp;
      menu.style.width = `${availableWidth}px`;
    }

    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const availableBelow = viewportBottom - margin - triggerRect.bottom - gap;
    const availableAbove = triggerRect.top - viewportTop - margin - gap;
    const menuLimit = 420;
    const desiredHeight = Math.min(menu.scrollHeight || menu.offsetHeight || menuLimit, menuLimit);
    const openAbove = availableBelow < desiredHeight && availableAbove > availableBelow;
    const availableHeight = openAbove ? availableAbove : availableBelow;
    const maxHeight = Math.min(Math.max(availableHeight, 120), menuLimit);
    const topVp = openAbove
      ? Math.max(viewportTop + margin, triggerRect.top - gap - maxHeight)
      : triggerRect.bottom + gap;

    menu.style.maxHeight = `${maxHeight}px`;
    menu.style.top = `${topVp - originRect.top}px`;
    menu.style.left = `${leftVp - originRect.left}px`;
    menu.style.right = "";
  }

  private _positionSourceSettingsPopover(): void {
    const sourceId = this._sourceSettingsSourceId;
    if (!sourceId) return;

    const popover = this.renderRoot?.querySelector("[data-source-settings-popover]") as HTMLElement | null;
    const chips = Array.from(this.renderRoot?.querySelectorAll(".source-chip") ?? []) as HTMLElement[];
    const chip = chips.find((item) => item.dataset.sourceId === sourceId);
    if (!popover || !chip) return;

    popover.style.top = "0";
    popover.style.left = "0";
    popover.style.right = "";

    const originRect = popover.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    const hostRect = this.getBoundingClientRect();
    const margin = 8;
    const popoverWidth = Math.min(280, Math.max(220, hostRect.width - margin * 2));
    popover.style.width = `${popoverWidth}px`;

    const leftBoundary = hostRect.left + margin;
    const rightBoundary = hostRect.right - margin;
    const leftVp = Math.max(leftBoundary, Math.min(chipRect.left, rightBoundary - popoverWidth));
    const topBelow = chipRect.bottom + 6;
    const topAbove = chipRect.top - popover.offsetHeight - 6;
    const topVp = topBelow + popover.offsetHeight <= window.innerHeight - margin
      ? topBelow
      : Math.max(margin, topAbove);

    popover.style.left = `${leftVp - originRect.left}px`;
    popover.style.top = `${topVp - originRect.top}px`;
  }

  private _openEntityActions(entityId: string, anchor: HTMLElement, _event: MouseEvent): boolean {
    if (!this.hass?.states[entityId]) return false;
    if (!explicitTargetEntityIds(this._selectedTargets).includes(entityId)) return false;

    const rect = anchor.getBoundingClientRect();
    this._sourceSettingsSourceId = undefined;
    this._entityActionsAnchorRect = {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
    this._entityActionsEntityId = entityId;
    return true;
  }

  private _closeEntityActions(): void {
    this._entityActionsEntityId = undefined;
    this._entityActionsAnchorRect = undefined;
  }

  private _selectAttributesFromEntityActions(): void {
    const entityId = this._entityActionsEntityId;
    if (!entityId) return;

    this._closeEntityActions();
    this._openAttributeMenu(entityId);
  }

  private _positionEntityActionsPopover(): void {
    const anchorRect = this._entityActionsAnchorRect;
    const popover = this.renderRoot.querySelector<HTMLElement>("[data-entity-actions-popover]");
    if (!anchorRect || !popover) return;

    popover.style.top = "0";
    popover.style.left = "0";
    const originRect = popover.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth);
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const leftVp = Math.max(
      viewportLeft + margin,
      Math.min(anchorRect.left, viewportRight - margin - width),
    );
    const belowTop = anchorRect.bottom + gap;
    const aboveTop = anchorRect.top - gap - height;
    const preferredTop = belowTop + height <= viewportBottom - margin ? belowTop : aboveTop;
    const topVp = Math.max(
      viewportTop + margin,
      Math.min(preferredTop, viewportBottom - margin - height),
    );

    popover.style.left = `${leftVp - originRect.left}px`;
    popover.style.top = `${topVp - originRect.top}px`;
  }

  private _closeAttributeMenu(): void {
    this._closeBrowserHistoryLayer("attribute-picker", () => this._closePickerOverlay());
  }

  private _onEntitySelected(entityId: string): void {
    this._selectingEntityForAttributeMenu = true;
    // Selecting an entity closes the HA picker overlay; ensure state stays in sync
    // even if `picker-closed` is not delivered.
    this._entityPickerOpen = false;
    this._openAttributeMenu(entityId);

    queueMicrotask(() => {
      this._selectingEntityForAttributeMenu = false;
    });
  }

  private _onEntityPickerOpened(): void {
    if (this._entityPickerOpen && !this._attributeMenuOpen) return;

    this._entityPickerOpen = true;
    this._attributeMenuOpen = false;
    this._pushBrowserHistoryLayer("target-picker");
    if (!this._targetPickerReady) {
      void ensureTargetPicker().then((ready) => {
        this._targetPickerReady = ready && customElements.get("ha-target-picker") !== undefined;
        this._targetPickerLoadComplete = true;
      });
    }
  }

  private _onEntityPickerClosed(): void {
    if (this._pendingAttributeEntityId) {
      this._entityPickerOpen = false;
      this._schedulePendingAttributeMenu();
      return;
    }
    if (this._selectingEntityForAttributeMenu) {
      this._entityPickerOpen = false;
      return;
    }

    this._closeBrowserHistoryLayer("target-picker", () => {
      this._entityPickerOpen = false;
    });
  }

  private _openAttributeMenu(entityId: string): void {
    const knownIds = new Set(this._pickerEntities().map((entity) => entity.entity_id));
    if (!knownIds.has(entityId)) this._customEntityIds = [...this._customEntityIds, entityId];
    this._selectedEntityId = entityId;
    this._path = [];
    this._attributeSearch = "";
    this._attributeMenuOpen = true;
    if (this._browserHistoryEntry()?.layer === "target-picker") {
      this._replaceBrowserHistoryLayer("attribute-picker");
    } else {
      this._pushBrowserHistoryLayer("attribute-picker");
    }
  }

  private _openPendingAttributeMenu(): boolean {
    const entityId = this._pendingAttributeEntityId;
    if (!entityId) return false;
    this._pendingAttributeEntityId = undefined;
    this._entityPickerOpen = false;
    this._openAttributeMenu(entityId);
    return true;
  }

  private _schedulePendingAttributeMenu(): void {
    if (!this._pendingAttributeEntityId) return;
    if (this._pendingAttributeOpenTimer !== undefined) clearTimeout(this._pendingAttributeOpenTimer);
    this._pendingAttributeOpenTimer = setTimeout(() => {
      this._pendingAttributeOpenTimer = undefined;
      this._openPendingAttributeMenu();
    }, ATTRIBUTE_HANDOFF_DELAY_MS);
  }

  private _onTargetSelectionChanged(value: unknown, openAddedEntityAttributes = true): void {
    const previous = this._selectedTargets;
    const nativeNext = normalizeTargetSelection(value as HistoryTargetSelection | null | undefined);
    const previousExplicit = new Set(explicitTargetEntityIds(previous));
    const nativeNextExplicit = explicitTargetEntityIds(nativeNext);
    const addedExplicit = nativeNextExplicit.filter((entityId) => !previousExplicit.has(entityId));
    const browseEntityId = openAddedEntityAttributes
      && addedExplicit.length === 1
      && !groupedTargetWasRemoved(previous, nativeNext)
      ? addedExplicit[0]
      : undefined;
    const next = browseEntityId
      ? normalizeTargetSelection({
          ...nativeNext,
          entity_id: nativeNextExplicit.filter((entityId) => entityId !== browseEntityId),
        })
      : nativeNext;
    const nextExplicit = explicitTargetEntityIds(next);
    const previousEffective = new Set(this.hass ? resolveTargetEntityIds(this.hass, previous) : []);
    this._selectedTargets = next;
    if (this._entityActionsEntityId && !nextExplicit.includes(this._entityActionsEntityId)) {
      this._closeEntityActions();
    }
    const entityIds = this.hass ? resolveTargetEntityIds(this.hass, next) : [];
    const nextEffective = new Set(entityIds);
    this._targetSettings = Object.fromEntries(
      Object.entries(this._targetSettings).filter(([entityId]) => nextEffective.has(entityId)),
    );

    if (browseEntityId) {
      this._pendingAttributeEntityId = browseEntityId;
      this._schedulePendingAttributeMenu();
    }
    for (const entityId of nextExplicit.filter((id) => !previousExplicit.has(id))) {
      if (openAddedEntityAttributes) continue;
      const source = this.hass?.states[entityId] ? entityStateSource(this.hass.states[entityId]!) : undefined;
      if (source) this._emitSeriesEvent("series-added", { source });
    }
    for (const entityId of explicitTargetEntityIds(previous)) {
      if (!nextExplicit.includes(entityId) && previousEffective.has(entityId) && !nextEffective.has(entityId)) {
        this._emitSeriesEvent("series-removed", { sourceId: `state:${entityId}` });
      }
    }
    this.dispatchEvent(new CustomEvent("target-selection-changed", {
      detail: { targets: next, entityIds },
      bubbles: true,
      composed: true,
    }));
  }

  private _setExplicitTargetEntity(entityId: string, selected: boolean, openAttributes = true): void {
    const current = explicitTargetEntityIds(this._selectedTargets);
    const entityIds = selected
      ? [...new Set([...current, entityId])]
      : current.filter((id) => id !== entityId);
    this._onTargetSelectionChanged({ ...this._selectedTargets, entity_id: entityIds }, openAttributes);
  }

  private _emitSeriesEvent(name: "series-added" | "series-removed", detail: Record<string, unknown>): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  // When the attribute browser is open, swallow outside pointer/mouse events
  // before HA's dialog scrim handler fires. Otherwise mwc-dialog's scrim logic
  // (which reacts to pointerdown) would close the parent dialog when the user
  // only meant to dismiss the attribute browser.
  private _handleDocumentPointerDown = (event: Event): void => {
    this._lastPointerDownInside = this._isEventInsideAttributeOverlay(event);
    if (!this._attributeMenuOpen && !this._sourceSettingsSourceId && !this._entityActionsEntityId) return;
    if (this._lastPointerDownInside) return;
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  private _handleDocumentClick = (event: Event): void => {
    if (!this._attributeMenuOpen && !this._sourceSettingsSourceId && !this._entityActionsEntityId) {
      this._lastPointerDownInside = false;
      return;
    }
    const pointerWasInside = this._lastPointerDownInside;
    this._lastPointerDownInside = false;
    if (pointerWasInside) return;
    if (this._isEventInsideAttributeOverlay(event)) return;

    if (this._entityActionsEntityId) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      this._closeEntityActions();
      return;
    }

    if (this._sourceSettingsSourceId) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      this._sourceSettingsSourceId = undefined;
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    this._closeAttributeMenu();
  };

  private _isEventInsideAttributeOverlay(event: Event): boolean {
    const path = event.composedPath();

    const menu = this.renderRoot?.querySelector(".entity-menu");
    if (menu && this._pathContainsElement(path, menu)) return true;

    const trigger = this.renderRoot?.querySelector(".target-picker, .entity-trigger");
    if (trigger && this._pathContainsElement(path, trigger)) return true;

    const targetChips = Array.from(this.renderRoot?.querySelectorAll(".target-chip") ?? []);
    if (targetChips.some((chip) => this._pathContainsElement(path, chip))) return true;

    const sourceSettingsPopover = this.renderRoot?.querySelector("[data-source-settings-popover]");
    if (sourceSettingsPopover && this._pathContainsElement(path, sourceSettingsPopover)) return true;

    const entityActionsPopover = this.renderRoot?.querySelector("[data-entity-actions-popover]");
    if (entityActionsPopover && this._pathContainsElement(path, entityActionsPopover)) return true;

    if (this._sourceSettingsSourceId) {
      const chips = Array.from(this.renderRoot?.querySelectorAll(".source-chip") ?? []) as HTMLElement[];
      const sourceSettingsChip = chips.find((chip) => chip.dataset.sourceId === this._sourceSettingsSourceId);
      if (sourceSettingsChip && this._pathContainsElement(path, sourceSettingsChip)) return true;
    }

    for (const el of path) {
      if (el === this) break;
      if (!(el instanceof HTMLElement)) continue;
      const tag = el.localName;
      if (
        tag === "ha-generic-picker" ||
        tag === "ha-target-picker" ||
        tag === "ha-combo-box" ||
        tag === "ha-picker-combo-box" ||
        tag === "wa-popover" ||
        tag === "vaadin-combo-box-overlay" ||
        tag === "mwc-menu-surface" ||
        tag === "md-menu"
      ) {
        return true;
      }
    }
    return false;
  }

  private _pathContainsElement(path: EventTarget[], element: Element): boolean {
    return path.some((target) => target instanceof Node && element.contains(target));
  }

  private _sourceWithAttributeUnit(source: HistorySource): HistorySource {
    if (source.kind !== "entity_attribute" || !source.path) return source;
    if (source.unit) return source;
    if (
      source.entityId.startsWith("climate.")
      && source.path.length === 1
      && CLIMATE_TEMPERATURE_ATTRIBUTES.has(source.path[0])
    ) {
      const unit = this._climateTemperatureUnit(source.entityId);
      if (unit) return { ...source, unit };
    }
    const mappedUnit = unitForAttributePath(source.path, this.attributeUnits ?? this.config?.attributeUnits);
    const unit = isAttributeTemperatureUnit(mappedUnit) ? this._resolvedTemperatureUnit() ?? mappedUnit : mappedUnit;
    if (!unit || source.unit === unit) return source;
    return { ...source, unit };
  }

  private _climateTemperatureUnit(entityId: string): string | undefined {
    const entity = this.hass?.states[entityId];
    const tempUnit = entity?.attributes.temperature_unit;
    if (typeof tempUnit === "string" && tempUnit !== "") return tempUnit;
    const uom = entity?.attributes.unit_of_measurement;
    if (typeof uom === "string" && uom !== "") return uom;
    const systemTempUnit = this.hass?.config?.unit_system?.temperature;
    return typeof systemTempUnit === "string" && systemTempUnit !== "" ? systemTempUnit : undefined;
  }

  private _expandedSelectedSources(source: HistorySource): HistorySource[] {
    if (source.kind !== "entity_state" || !source.entityId.startsWith("climate.")) {
      return [this._sourceWithAttributeUnit(source)];
    }

    const entity = this.hass?.states[source.entityId];
    if (!entity) return [this._sourceWithAttributeUnit(source)];

    const tempUnit = this._climateTemperatureUnit(source.entityId);
    const attributeSources = CLIMATE_LINE_ATTRIBUTES.map((attribute) => {
      const attrSource = attributeSource(entity, [attribute]);
      const fallbackSource: HistorySource = {
        id: `attr:${source.entityId}:${attribute}`,
        kind: "entity_attribute",
        entityId: source.entityId,
        label: attribute,
        path: [attribute],
        valueType: attribute === "hvac_action" ? "string" : "number",
        unit: CLIMATE_TEMPERATURE_ATTRIBUTES.has(attribute) ? tempUnit : undefined,
        scalePreference: source.scalePreference
      };
      const sourceForAttribute = attrSource ?? fallbackSource;
      const group = sourceGroup(source);
      if (CLIMATE_TEMPERATURE_ATTRIBUTES.has(attribute) && tempUnit) {
        return { ...sourceForAttribute, unit: tempUnit, group, scalePreference: source.scalePreference };
      }
      return CLIMATE_TEMPERATURE_ATTRIBUTES.has(attribute)
        ? { ...sourceForAttribute, group, scalePreference: source.scalePreference }
        : { ...sourceForAttribute, scalePreference: source.scalePreference };
    });

    return [this._sourceWithAttributeUnit(source), ...attributeSources.map((item) => this._sourceWithAttributeUnit(item))];
  }

  private _addSource(source: HistorySource): void {
    const removedConfigSource = this._resolved?.series.find(
      (series) => series.id === source.id && series.forced === false && this._removedConfigSourceIds.includes(series.id)
    );
    if (removedConfigSource) {
      this._removedConfigSourceIds = this._removedConfigSourceIds.filter((id) => id !== source.id);
      this._hiddenSeriesIds = this._hiddenSeriesIds.filter((id) => id !== source.id);
      return;
    }

    if (source.kind === "entity_state") {
      this._setExplicitTargetEntity(source.entityId, true, false);
      return;
    }

    if (this._selectedSources.some((selected) => selected.id === source.id)) {
      return;
    }
    if (this._pendingAddedSources.some((selected) => selected.id === source.id)) {
      return;
    }
    if ((this._resolved?.series ?? []).some((s) => s.id === source.id)) {
      return;
    }

    const sourceWithUnit = this._sourceWithAttributeUnit(source);

    this._pendingAddedSources = [...this._pendingAddedSources, sourceWithUnit];

    this.dispatchEvent(
      new CustomEvent("series-added", {
        detail: { source: sourceWithUnit },
        bubbles: true,
        composed: true
      })
    );

    if (this._sourceAddBatchTimer !== undefined) {
      clearTimeout(this._sourceAddBatchTimer);
    }

    this._sourceAddBatchTimer = setTimeout(() => this._flushPendingAddedSources(), SOURCE_ADD_BATCH_MS);
  }

  private _flushPendingAddedSources(): void {
    this._sourceAddBatchTimer = undefined;
    if (this._pendingAddedSources.length === 0) return;

    const existing = new Set(this._selectedSources.map((source) => source.id));
    const added = this._pendingAddedSources.filter((source) => !existing.has(source.id));

    this._pendingAddedSources = [];

    if (added.length === 0) return;

    this._selectedSources = [...this._selectedSources, ...added];
    void this.requestUpdate();
  }

  private _removeSource(sourceId: string): void {
    const source = this._selectedSources.find((s) => s.id === sourceId);
    this._pendingAddedSources = this._pendingAddedSources.filter((s) => s.id !== sourceId);
    if (this._sourceSettingsSourceId === sourceId) {
      this._sourceSettingsSourceId = undefined;
    }

    const removableConfigSource = this._activeResolvedSeries().find((s) => s.id === sourceId && s.forced === false);
    if (removableConfigSource) {
      this._removedConfigSourceIds = [...this._removedConfigSourceIds, sourceId];
      this._hiddenSeriesIds = this._hiddenSeriesIds.filter((hs) => hs !== sourceId);
      this._data.removeSources([sourceId]);
      this.dispatchEvent(
        new CustomEvent("series-removed", {
          detail: { sourceId },
          bubbles: true,
          composed: true
        })
      );
      return;
    }

    if (sourceId.startsWith("state:")) {
      const entityId = sourceId.slice("state:".length);
      if (explicitTargetEntityIds(this._selectedTargets).includes(entityId)) {
        this._setExplicitTargetEntity(entityId, false);
      }
      return;
    }

    if (!source || this._isDefaultSource(source)) {
      return;
    }

    this._selectedSources = this._selectedSources.filter((s) => s.id !== sourceId);
    this._hiddenSeriesIds = this._hiddenSeriesIds.filter((hs) => hs !== sourceId);

    this.dispatchEvent(
      new CustomEvent("series-removed", {
        detail: { sourceId },
        bubbles: true,
        composed: true
      })
    );

    void this.requestUpdate();
  }

  private _sourceSettingsSource(): HistorySource | undefined {
    return this._selectedSources.find((source) => source.id === this._sourceSettingsSourceId);
  }

  private _openSourceSettings(source: HistorySource): void {
    if (source.kind !== "entity_attribute" && source.kind !== "entity_state") return;
    this._closeEntityActions();
    this._sourceSettingsSourceId = source.id;
  }

  private _updateTargetSettings(entityId: string, patch: Partial<TargetSettings>): void {
    if (!explicitTargetEntityIds(this._selectedTargets).includes(entityId)) return;
    const merged = Object.fromEntries(
      Object.entries({ ...this._targetSettings[entityId], ...patch }).filter(([, value]) => value !== undefined),
    ) as TargetSettings;
    const next = { ...this._targetSettings };
    if (Object.keys(merged).length === 0) delete next[entityId];
    else next[entityId] = merged;
    this._targetSettings = next;
  }

  private _updateSourceSettings(patch: Pick<HistorySource, "unit" | "group" | "scaleGroup" | "decimals">): void {
    const sourceId = this._sourceSettingsSourceId;
    if (!sourceId) return;

    this._selectedSources = this._selectedSources.map((source) => source.id === sourceId
      ? { ...source, ...patch }
      : source);

    void this.requestUpdate();
  }

  private _onSourceDragStart(sourceId: string, event: DragEvent): void {
    const source = this._selectedSources.find((item) => item.id === sourceId);

    if (!source || this._isDefaultSource(source)) {
      event.preventDefault();
      return;
    }

    this._draggingSourceId = sourceId;
    this._dragStartSourceIds = this._selectedSources.map((item) => item.id);
    this._dragDropCommitted = false;
    event.dataTransfer?.setData("text/plain", sourceId);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  }

  private _onSourceDragEnd(): void {
    if (!this._dragDropCommitted && this._dragStartSourceIds) {
      const order = new Map(this._dragStartSourceIds.map((id, index) => [id, index]));

      this._selectedSources = [...this._selectedSources].sort(
        (left, right) => (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.id) ?? Number.MAX_SAFE_INTEGER)
      );
    }

    this._draggingSourceId = undefined;
    this._dragStartSourceIds = undefined;
    this._dragDropCommitted = false;
  }

  private _onSourceDragOver(targetSourceId: string | undefined, event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }

    const draggedId = this._draggingSourceId ?? event.dataTransfer?.getData("text/plain");
    if (!draggedId) return;

    this._previewSourceOrder(draggedId, targetSourceId);
  }

  private _onSourceDrop(targetSourceId: string | undefined, event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    const draggedId = this._draggingSourceId ?? event.dataTransfer?.getData("text/plain");
    if (!draggedId) return;

    this._previewSourceOrder(draggedId, targetSourceId);
    this._dragDropCommitted = true;
    this.dispatchEvent(
      new CustomEvent("series-reordered", {
        detail: { sourceIds: this._selectedSources.map((source) => source.id) },
        bubbles: true,
        composed: true
      })
    );

    void this.requestUpdate();
  }

  private _previewSourceOrder(draggedId: string, targetSourceId: string | undefined): void {
    if (draggedId === targetSourceId) return;

    const dragged = this._selectedSources.find((source) => source.id === draggedId);
    if (!dragged || this._isDefaultSource(dragged)) return;

    const withoutDragged = this._selectedSources.filter((source) => source.id !== draggedId);
    const targetIndex = targetSourceId
      ? withoutDragged.findIndex((source) => source.id === targetSourceId)
      : withoutDragged.length;

    if (targetIndex < 0) return;

    const nextSources = [
      ...withoutDragged.slice(0, targetIndex),
      dragged,
      ...withoutDragged.slice(targetIndex)
    ];
    if (nextSources.map((source) => source.id).join("|") === this._selectedSources.map((source) => source.id).join("|")) return;

    this._selectedSources = nextSources;
    void this.requestUpdate();
  }
}
