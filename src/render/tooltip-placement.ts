export type TooltipSide = "left" | "right";

/** Which edge of the tooltip sits at its anchor x. */
export type TooltipEdge = "left" | "right";

/** Horizontal space kept between the inspected instant and the tooltip. */
export const TOOLTIP_SIDE_GAP = 14;

/** Minimum space kept between the tooltip and the edge of the chart container. */
export const TOOLTIP_EDGE_MARGIN = 8;

/**
 * Extra room the preferred (right) side needs before a tooltip that moved to the left
 * comes back, so it does not flip back and forth around the boundary.
 */
export const TOOLTIP_FLIP_HYSTERESIS = 32;

export interface TooltipSideInput {
  /** Left-most x of the pointer and the highlighted instant, in container pixels. */
  spanLeft: number;
  /** Right-most x of the pointer and the highlighted instant, in container pixels. */
  spanRight: number;
  tooltipWidth: number;
  containerWidth: number;
  /** Side used by the previous tooltip, if it was beside the cursor. */
  previous?: TooltipSide;
}

/**
 * Picks the side of the cursor where the tooltip fits, preferring the right.
 * Returns `undefined` when neither side has room (narrow container), so the caller
 * can fall back to a placement above or below the cursor.
 */
export function chooseTooltipSide(input: TooltipSideInput): TooltipSide | undefined {
  const { spanLeft, spanRight, tooltipWidth, containerWidth, previous } = input;
  const needed = TOOLTIP_SIDE_GAP + tooltipWidth + TOOLTIP_EDGE_MARGIN;
  const fitsRight = (extra: number): boolean => spanRight + needed + extra <= containerWidth;
  const fitsLeft = (): boolean => spanLeft - needed >= 0;

  if (previous === "left") {
    if (fitsRight(TOOLTIP_FLIP_HYSTERESIS)) return "right";
    if (fitsLeft()) return "left";
    return fitsRight(0) ? "right" : undefined;
  }

  if (fitsRight(0)) return "right";
  return fitsLeft() ? "left" : undefined;
}

/** Container x of the tooltip edge that touches the cursor: its left edge on the right side, its right edge on the left side. */
export function tooltipAnchorX(side: TooltipSide, spanLeft: number, spanRight: number): number {
  return side === "right" ? spanRight + TOOLTIP_SIDE_GAP : spanLeft - TOOLTIP_SIDE_GAP;
}

/** Tooltip width on touch screens, as a share of the graph width, so most of the graph stays visible. */
export const TOUCH_TOOLTIP_WIDTH_RATIO = 0.5;

/** Narrowest touch tooltip cap: enough for a timestamp and a value row. */
export const TOUCH_TOOLTIP_MIN_WIDTH = 170;

/** Width cap of a touch tooltip; longer series names are truncated, the font stays as is. */
export function touchTooltipMaxWidth(graphWidth: number): number {
  return Math.max(TOUCH_TOOLTIP_MIN_WIDTH, Math.round(graphWidth * TOUCH_TOOLTIP_WIDTH_RATIO));
}

export interface TouchSideInput {
  /** Left-most x of the finger and the highlighted instant, in container pixels. */
  spanLeft: number;
  /** Right-most x of the finger and the highlighted instant, in container pixels. */
  spanRight: number;
  graphLeft: number;
  graphWidth: number;
  tooltipWidth: number;
  /** Side of the previous tooltip. */
  previous?: TooltipSide;
}

/**
 * Side of the graph where a touch tooltip is pinned, so that it does not cover the finger or
 * the highlighted instant. The tooltip keeps its previous side while it still clears them, which
 * avoids jumping across the graph, and otherwise takes the side that clears them. When neither
 * does (narrow graph), it takes the half opposite the finger.
 */
export function chooseTouchSide(input: TouchSideInput): TooltipSide {
  const { spanLeft, spanRight, graphLeft, graphWidth, tooltipWidth, previous } = input;
  const clearance = TOOLTIP_SIDE_GAP + tooltipWidth + TOOLTIP_EDGE_MARGIN;
  const clearsOnRight = graphLeft + graphWidth - spanRight >= clearance;
  const clearsOnLeft = spanLeft - graphLeft >= clearance;
  const oppositeHalf = (spanLeft + spanRight) / 2 - graphLeft < graphWidth / 2 ? "right" : "left";

  if (previous === "right" && clearsOnRight) return "right";
  if (previous === "left" && clearsOnLeft) return "left";
  if (clearsOnRight && clearsOnLeft) return oppositeHalf;
  if (clearsOnRight) return "right";
  if (clearsOnLeft) return "left";
  return oppositeHalf;
}

/** Container x and anchored tooltip edge for a tooltip pinned to one side of the graph. */
export function touchTooltipAnchor(
  side: TooltipSide,
  graphLeft: number,
  graphWidth: number,
): { anchorX: number; anchorEdge: TooltipEdge } {
  return side === "right"
    ? { anchorX: graphLeft + graphWidth - TOOLTIP_EDGE_MARGIN, anchorEdge: "right" }
    : { anchorX: graphLeft + TOOLTIP_EDGE_MARGIN, anchorEdge: "left" };
}

/** Vertically centres the tooltip on the pointer, kept inside [minTop, maxBottom]. */
export function centeredTooltipTop(
  pointerY: number,
  tooltipHeight: number,
  minTop: number,
  maxBottom: number,
): number {
  const maxTop = Math.max(minTop, maxBottom - tooltipHeight);
  return Math.min(Math.max(pointerY - tooltipHeight / 2, minTop), maxTop);
}
