import { html, nothing, type TemplateResult } from "lit";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { PLOT_LEFT, PLOT_RIGHT, PLOT_WIDTH, xFor } from "../render/chart.js";
import type { HistorySeries } from "../data/history.js";
import { formatNumericValue } from "../data/decimal-precision.js";
import {
  centeredTooltipTop,
  chooseTooltipSide,
  chooseTouchSide,
  tooltipAnchorX,
  touchTooltipAnchor,
  touchTooltipMaxWidth,
  type TooltipEdge,
} from "../render/tooltip-placement.js";

/** Width assumed for a tooltip that has not been measured yet; the real width replaces it after the first render. */
const FALLBACK_TOOLTIP_WIDTH = 240;

/** Gap (px) between the top of the graph and a touch tooltip. */
const TOUCH_TOP_INSET = 8;

export interface SyncedSeries {
  id: string;
  label: string;
  color: string;
  decimals?: number;
  unit?: string;
}

export interface TooltipValue {
  label: string;
  color: string;
  value: string;
  /** Unit of the series, when it has one; `value` stays the bare formatted number. */
  unit?: string;
}

export interface TooltipState {
  x: number;
  tooltipX: number;
  y: number;
  /** Container x (px) where the tooltip is anchored, used by the "left" and "right" placements. */
  anchorX: number;
  /** Edge of the tooltip that sits at `anchorX`. */
  anchorEdge: TooltipEdge;
  /** True on touch screens, where the tooltip shows colored dots and values only. */
  touch: boolean;
  /**
   * "left" / "right": beside the cursor with a pointer, pinned to that side of the graph on touch
   * (the half opposite the finger). "above" / "below": pointer in a container too narrow for a side.
   */
  placement: "above" | "below" | "left" | "right";
  rowCount: number;
  activeLeft: number;
  activeTop: number;
  activeWidth: number;
  activeHeight: number;
  activeKey: string;
  time: number;
  values: TooltipValue[];
}

interface TooltipPoint {
  time: number;
  /** `null` starts a gap, as in `HistoryPoint`. */
  value: number | string | boolean | null;
}

interface InternalSeries {
  id: string;
  label: string;
  color: string;
  decimals?: number;
  unit?: string;
  points: TooltipPoint[];
}

interface PointerChartPoint {
  x: number;
  y: number;
  /** Pointer x in container pixels. */
  left: number;
  containerWidth: number;
  viewportTop: number;
  viewportBottom: number;
  activeLeft: number;
  activeTop: number;
  activeWidth: number;
  activeHeight: number;
  activeIds: Set<string>;
  activeKey: string;
  touchLike: boolean;
}

/** Converts an x in the fixed SVG frame to pixels inside the chart container. */
function svgXToContainerPx(svgX: number, activeLeft: number, activeWidth: number): number {
  return activeLeft + ((svgX - PLOT_LEFT) / PLOT_WIDTH) * activeWidth;
}

export class TooltipController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & EventTarget & { renderRoot?: ParentNode };

  tooltip: TooltipState | undefined = undefined;

  private _series: InternalSeries[] = [];
  private _fetchedRef?: HistorySeries[];
  private _cacheKey = "";
  private _language?: string;
  private _frame?: number;
  private _pendingPoint?: PointerChartPoint;
  private _timeBounds = { start: 0, end: 1 };
  private _measuredTooltip?: { rowCount: number; height: number; width: number };

  constructor(host: ReactiveControllerHost & EventTarget & { renderRoot?: ParentNode }) {
    this._host = host;
    host.addController(this);
  }

  hostConnected(): void {}

  hostDisconnected(): void {
    if (this._frame !== undefined) {
      cancelAnimationFrame(this._frame);
      this._frame = undefined;
    }
  }

  hostUpdated(): void {
    if (!this.tooltip) return;

    const tooltipEl = this._host.renderRoot?.querySelector?.(".tooltip");
    if (!(tooltipEl instanceof HTMLElement)) return;

    const { height, width } = tooltipEl.getBoundingClientRect();
    const rowCount = this.tooltip.rowCount;
    const previous = this._measuredTooltip;
    if (
      height <= 0 ||
      width <= 0 ||
      (previous?.rowCount === rowCount && Math.abs(previous.height - height) < 1 && Math.abs(previous.width - width) < 1)
    ) {
      return;
    }

    this._measuredTooltip = { rowCount, height, width };
    this._apply();
  }

  /** Call each render cycle to keep chart dimensions + series data up to date. */
  sync(
    series: SyncedSeries[],
    fetched: HistorySeries[],
    hiddenIds: string[],
    _chartHeight: number,
    timeBounds: { start: number; end: number },
    language?: string,
  ): void {
    this._timeBounds = timeBounds;
    this._language = language;
    this._rebuildCache(series, fetched, hiddenIds);
  }

  private _rebuildCache(
    series: SyncedSeries[],
    fetched: HistorySeries[],
    hiddenIds: string[]
  ): void {
    const key = JSON.stringify([series, hiddenIds, this._language, fetched.map((s) => s.points.length)]);

    if (this._fetchedRef === fetched && this._cacheKey === key) return;

    this._fetchedRef = fetched;
    this._cacheKey = key;

    this._series = series
      .filter((s) => !hiddenIds.includes(s.id))
      .flatMap((s) => {
        const f = fetched.find((fs) => fs.source.id === s.id);
        if (!f || f.points.length === 0) return [];
        return [{ id: s.id, label: s.label, color: s.color, decimals: s.decimals, unit: s.unit, points: f.points }];
      });
    this._clear();
  }

  handlePointerMove(event: PointerEvent): void {
    const pt = this._svgPoint(event);
    this._queuePoint(pt);
  }

  private _queuePoint(pt: PointerChartPoint | undefined): void {
    if (!pt) {
      this._clear();
      return;
    }

    this._pendingPoint = pt;

    if (this._frame !== undefined) return;

    this._frame = requestAnimationFrame(() => {
      this._frame = undefined;
      this._apply();
    });
  }

  handlePointerLeave(): void {
    this._pendingPoint = undefined;
    this._clear();
  }

  private _clear(): void {
    if (this.tooltip === undefined) return;

    this.tooltip = undefined;
    this._host.requestUpdate();
    this._emit();
  }

  private _apply(): void {
    const pt = this._pendingPoint;
    if (!pt) return;

    const targetTime = this._timeAt(pt.x);
    const activeSeries = this._series.filter((s) => pt.activeIds.has(s.id));
    const selectedPoint = this._nearestPoint(activeSeries, targetTime);
    if (!selectedPoint) {
      if (this.tooltip !== undefined) {
        this.tooltip = undefined;
        this._host.requestUpdate();
        this._emit();
      }
      return;
    }
    const selectedTime = selectedPoint.time;
    const values: TooltipValue[] = activeSeries.flatMap((s) => {
      const p = this._pointAtOrBefore(s.points, selectedTime);
      // A series inside a gap has no value at that instant.
      return p && p.value !== null ? [{ label: s.label, color: s.color, value: formatNumericValue(p.value, s.decimals, this._language), unit: s.unit }] : [];
    });
    const rowCount = values.length;
    const tooltipHeight = this._tooltipHeight(rowCount);
    const selectedX = xFor(selectedTime, this._timeBounds);
    const { placement, anchorX, anchorEdge, y: tooltipY } = this._layout(pt, selectedX, tooltipHeight);

    if (values.length === 0) {
      if (this.tooltip !== undefined) {
        this.tooltip = undefined;
        this._host.requestUpdate();
        this._emit();
      }
      return;
    }

    if (
      this.tooltip?.time === selectedTime &&
      this.tooltip.activeLeft === pt.activeLeft &&
      this.tooltip.activeTop === pt.activeTop &&
      this.tooltip.activeWidth === pt.activeWidth &&
      this.tooltip.activeHeight === pt.activeHeight &&
      this.tooltip.activeKey === pt.activeKey &&
      Math.abs(this.tooltip.tooltipX - Math.min(Math.max(pt.x, PLOT_LEFT + 80), PLOT_RIGHT - 80)) < 1 &&
      Math.abs(this.tooltip.y - tooltipY) < 1 &&
      Math.abs(this.tooltip.anchorX - anchorX) < 1 &&
      this.tooltip.anchorEdge === anchorEdge &&
      this.tooltip.touch === pt.touchLike &&
      this.tooltip.placement === placement &&
      this.tooltip.rowCount === rowCount
    ) {
      return;
    }

    const tooltipX = Math.min(Math.max(pt.x, PLOT_LEFT + 80), PLOT_RIGHT - 80);

    this.tooltip = {
      x: selectedX,
      tooltipX,
      y: tooltipY,
      anchorX,
      anchorEdge,
      touch: pt.touchLike,
      placement,
      rowCount,
      activeLeft: pt.activeLeft,
      activeTop: pt.activeTop,
      activeWidth: pt.activeWidth,
      activeHeight: pt.activeHeight,
      activeKey: pt.activeKey,
      time: selectedTime,
      values
    };

    this._host.requestUpdate();
    this._emit();
  }

  /**
   * A pointer gets the tooltip beside both itself and the highlighted instant, so neither the
   * cursor nor the axis line (snapped to the nearest data point) is covered; a container too
   * narrow for either side falls back to above or below the cursor. A finger hides what is
   * under it, so touch pins a compact tooltip (dots and values, no labels) to the top of the
   * side of the graph that clears the finger.
   */
  private _layout(
    pt: PointerChartPoint,
    selectedX: number,
    tooltipHeight: number,
  ): { placement: TooltipState["placement"]; anchorX: number; anchorEdge: TooltipEdge; y: number } {
    const axisLeft = svgXToContainerPx(selectedX, pt.activeLeft, pt.activeWidth);
    const spanLeft = Math.min(pt.left, axisLeft);
    const spanRight = Math.max(pt.left, axisLeft);
    const previous = this.tooltip?.placement;
    const previousSide = previous === "left" || previous === "right" ? previous : undefined;

    if (pt.touchLike) {
      const side = chooseTouchSide({
        spanLeft,
        spanRight,
        graphLeft: pt.activeLeft,
        graphWidth: pt.activeWidth,
        tooltipWidth: this._tooltipWidth(),
        previous: previousSide,
      });
      const minTop = this._minTooltipTop(pt);
      const maxTop = Math.max(minTop, this._maxTooltipBottom(pt) - tooltipHeight);

      return {
        placement: side,
        ...touchTooltipAnchor(side, pt.activeLeft, pt.activeWidth),
        y: Math.min(Math.max(pt.activeTop + TOUCH_TOP_INSET, minTop), maxTop),
      };
    }

    const side = chooseTooltipSide({
      spanLeft,
      spanRight,
      tooltipWidth: this._tooltipWidth(),
      containerWidth: pt.containerWidth,
      previous: previousSide,
    });

    if (side) {
      return {
        placement: side,
        anchorX: tooltipAnchorX(side, spanLeft, spanRight),
        anchorEdge: side === "right" ? "left" : "right",
        y: centeredTooltipTop(pt.y, tooltipHeight, this._minTooltipTop(pt), this._maxTooltipBottom(pt)),
      };
    }

    const placement = this._placement(pt, tooltipHeight);
    return { placement, anchorX: pt.left, anchorEdge: "left", y: this._tooltipY(pt, placement, tooltipHeight) };
  }

  private _placement(pt: PointerChartPoint, tooltipHeight: number): "above" | "below" {
    const activeBottom = pt.activeTop + pt.activeHeight;
    const preferred = activeBottom - pt.y < 120 ? "above" : "below";
    const minTop = this._minTooltipTop(pt);
    const maxBottom = this._maxTooltipBottom(pt);
    const aboveTop = this._tooltipAnchorY(pt) - tooltipHeight - 10;
    const belowBottom = this._tooltipAnchorY(pt) + tooltipHeight + 10;
    const aboveFits = aboveTop >= minTop;
    const belowFits = belowBottom <= maxBottom;

    if (preferred === "above" && aboveFits) return "above";
    if (preferred === "below" && belowFits) return "below";
    if (aboveFits) return "above";
    if (belowFits) return "below";

    const aboveSpace = this._tooltipAnchorY(pt) - minTop;
    const belowSpace = maxBottom - this._tooltipAnchorY(pt);
    return aboveSpace >= belowSpace ? "above" : "below";
  }

  private _tooltipY(pt: PointerChartPoint, placement: "above" | "below", tooltipHeight: number): number {
    const desired = placement === "above"
      ? this._tooltipAnchorY(pt) - tooltipHeight - 10
      : this._tooltipAnchorY(pt) + 10;
    const minTop = this._minTooltipTop(pt);
    const maxTop = Math.max(minTop, this._maxTooltipBottom(pt) - tooltipHeight);

    return Math.min(Math.max(desired, minTop), maxTop);
  }

  private _tooltipAnchorY(pt: PointerChartPoint): number {
    return Math.min(Math.max(pt.y, pt.activeTop + 28), pt.activeTop + pt.activeHeight - 28);
  }

  private _tooltipHeight(rowCount: number): number {
    if (this._measuredTooltip?.rowCount === rowCount) return this._measuredTooltip.height;

    return 34 + rowCount * 18;
  }

  private _tooltipWidth(): number {
    return this._measuredTooltip?.width ?? FALLBACK_TOOLTIP_WIDTH;
  }

  private _minTooltipTop(pt: PointerChartPoint): number {
    return Math.max(8, pt.viewportTop + 8);
  }

  private _maxTooltipBottom(pt: PointerChartPoint): number {
    return Math.max(this._minTooltipTop(pt) + 40, pt.viewportBottom - 8);
  }

  private _emit(): void {
    this._host.dispatchEvent(
      new CustomEvent("tooltip-changed", {
        detail: this.tooltip ? { time: this.tooltip.time, values: this.tooltip.values } : null,
        bubbles: true,
        composed: true
      })
    );
  }

  private _nearest(points: TooltipPoint[], time: number): TooltipPoint | undefined {
    if (points.length === 0) return undefined;

    let low = 0;
    let high = points.length - 1;

    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (points[mid].time < time) low = mid + 1;
      else high = mid;
    }

    const cur = points[low];
    const prev = low > 0 ? points[low - 1] : undefined;

    return prev && Math.abs(prev.time - time) < Math.abs(cur.time - time) ? prev : cur;
  }

  private _nearestPoint(series: InternalSeries[], time: number): TooltipPoint | undefined {
    let nearest: TooltipPoint | undefined;
    let distance = Number.POSITIVE_INFINITY;

    for (const item of series) {
      // A series inside a gap at the cursor offers no point: the nearest one lies across the gap.
      if (this._pointAtOrBefore(item.points, time)?.value === null) continue;

      const point = this._nearest(item.points, time);
      if (!point) continue;

      const pointDistance = Math.abs(point.time - time);
      if (pointDistance < distance) {
        nearest = point;
        distance = pointDistance;
      }
    }

    return nearest;
  }

  private _pointAtOrBefore(points: TooltipPoint[], time: number): TooltipPoint | undefined {
    if (points.length === 0) return undefined;

    let low = 0;
    let high = points.length - 1;

    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (points[mid].time <= time) low = mid;
      else high = mid - 1;
    }

    return points[low].time <= time ? points[low] : undefined;
  }

  private _timeAt(svgX: number): number {
    const ratio = Math.min(Math.max((svgX - PLOT_LEFT) / PLOT_WIDTH, 0), 1);
    return this._timeBounds.start + ratio * (this._timeBounds.end - this._timeBounds.start);
  }

  private _svgPoint(event: PointerEvent, container = event.currentTarget): PointerChartPoint | undefined {
    if (!(container instanceof Element)) return undefined;

    const canvas = event.composedPath().find((node): node is HTMLElement =>
      node instanceof HTMLElement && node.classList.contains("graph-canvas")
    );

    if (!canvas) return undefined;
    const activeIds = new Set((canvas.dataset.seriesIds ?? "").split("|").filter((id) => id !== ""));
    if (activeIds.size === 0) return undefined;

    const containerRect = container.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || containerRect.height;

    if (
      event.clientX < canvasRect.left ||
      event.clientX > canvasRect.right ||
      event.clientY < canvasRect.top ||
      event.clientY > canvasRect.bottom
    ) {
      return undefined;
    }

    const activeLeft = canvasRect.left - containerRect.left;
    const activeTop = canvasRect.top - containerRect.top;
    return {
      x: PLOT_LEFT + ((event.clientX - canvasRect.left) / canvasRect.width) * PLOT_WIDTH,
      y: event.clientY - containerRect.top,
      left: event.clientX - containerRect.left,
      containerWidth: containerRect.width,
      viewportTop: Math.max(0, -containerRect.top),
      viewportBottom: Math.min(containerRect.height, viewportHeight - containerRect.top),
      activeLeft,
      activeTop,
      activeWidth: canvasRect.width,
      activeHeight: canvasRect.height,
      activeIds,
      activeKey: [...activeIds].join("|"),
      touchLike: event.pointerType === "touch" || window.matchMedia("(hover: none) and (pointer: coarse)").matches
    };
  }

  renderTooltip(): TemplateResult | typeof nothing {
    if (!this.tooltip) return nothing;

    const { placement, activeLeft, activeWidth } = this.tooltip;
    const axisLeft = svgXToContainerPx(this.tooltip.x, activeLeft, activeWidth);
    const tooltipLeft = svgXToContainerPx(this.tooltip.tooltipX, activeLeft, activeWidth);
    const { anchorEdge, touch } = this.tooltip;
    const widthCap = touch ? `max-width:min(${touchTooltipMaxWidth(activeWidth)}px,calc(100% - 16px));` : "";
    const tooltipStyle = placement === "left" || placement === "right"
      ? `left:${this.tooltip.anchorX.toFixed(1)}px;top:${this.tooltip.y.toFixed(1)}px;transform:${anchorEdge === "right" ? "translateX(-100%)" : "none"};${widthCap}`
      : `left:clamp(150px,${tooltipLeft.toFixed(1)}px,calc(100% - 150px));top:${this.tooltip.y.toFixed(1)}px;transform:translateX(-50%);`;

    return html`
      <div class="tooltip-axis-pointer" style=${`left:${axisLeft.toFixed(1)}px;top:${this.tooltip.activeTop.toFixed(1)}px;height:${this.tooltip.activeHeight.toFixed(1)}px;`}></div>
      <div
        class="tooltip"
        data-placement=${placement}
        ?data-touch=${touch}
        style=${tooltipStyle}
      >
        <div class="tooltip-time">${new Date(this.tooltip.time).toLocaleString()}</div>
        ${this.tooltip.values.map(
          (v) => html`
            <div class="tooltip-row">
              <span class="tooltip-dot" style=${`background:${v.color}`}></span>
              ${touch ? nothing : html`<span class="tooltip-label">${v.label}</span>`}
              <span>${v.unit ? `${v.value}\u00a0${v.unit}` : v.value}</span>
            </div>
          `
        )}
      </div>
    `;
  }
}
