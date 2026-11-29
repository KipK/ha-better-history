export type TooltipSide = "left" | "right";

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
