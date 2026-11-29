import { describe, expect, it } from "vitest";
import {
  TOOLTIP_EDGE_MARGIN,
  TOOLTIP_FLIP_HYSTERESIS,
  TOOLTIP_SIDE_GAP,
  TOUCH_TOOLTIP_MIN_WIDTH,
  centeredTooltipTop,
  chooseTooltipSide,
  chooseTouchSide,
  tooltipAnchorX,
  touchTooltipAnchor,
  touchTooltipMaxWidth,
} from "../src/render/tooltip-placement.js";

const WIDTH = 200;
const CONTAINER = 800;
const NEEDED = TOOLTIP_SIDE_GAP + WIDTH + TOOLTIP_EDGE_MARGIN;

describe("chooseTooltipSide", () => {
  it("prefers the right side when it fits", () => {
    expect(chooseTooltipSide({ spanLeft: 300, spanRight: 300, tooltipWidth: WIDTH, containerWidth: CONTAINER })).toBe("right");
  });

  it("moves to the left near the right edge", () => {
    const x = CONTAINER - NEEDED + 1;
    expect(chooseTooltipSide({ spanLeft: x, spanRight: x, tooltipWidth: WIDTH, containerWidth: CONTAINER })).toBe("left");
  });

  it("keeps the right side up to the exact boundary", () => {
    const x = CONTAINER - NEEDED;
    expect(chooseTooltipSide({ spanLeft: x, spanRight: x, tooltipWidth: WIDTH, containerWidth: CONTAINER })).toBe("right");
  });

  it("uses the right-most of pointer and axis line for the right side", () => {
    expect(
      chooseTooltipSide({ spanLeft: 300, spanRight: CONTAINER - NEEDED + 20, tooltipWidth: WIDTH, containerWidth: CONTAINER }),
    ).toBe("left");
  });

  it("returns undefined when neither side fits", () => {
    expect(chooseTooltipSide({ spanLeft: 150, spanRight: 150, tooltipWidth: WIDTH, containerWidth: 320 })).toBeUndefined();
  });

  it("stays left until the right side has the hysteresis margin", () => {
    const base = CONTAINER - NEEDED;
    const near = base - TOOLTIP_FLIP_HYSTERESIS + 1;
    const clear = base - TOOLTIP_FLIP_HYSTERESIS;
    expect(chooseTooltipSide({ spanLeft: near, spanRight: near, tooltipWidth: WIDTH, containerWidth: CONTAINER, previous: "left" })).toBe("left");
    expect(chooseTooltipSide({ spanLeft: clear, spanRight: clear, tooltipWidth: WIDTH, containerWidth: CONTAINER, previous: "left" })).toBe("right");
  });

  it("falls back to the right when the previous left side no longer fits", () => {
    expect(chooseTooltipSide({ spanLeft: 100, spanRight: 100, tooltipWidth: WIDTH, containerWidth: CONTAINER, previous: "left" })).toBe("right");
  });
});

describe("tooltipAnchorX", () => {
  it("anchors the left edge beyond the right-most point and the right edge before the left-most", () => {
    expect(tooltipAnchorX("right", 100, 160)).toBe(160 + TOOLTIP_SIDE_GAP);
    expect(tooltipAnchorX("left", 100, 160)).toBe(100 - TOOLTIP_SIDE_GAP);
  });
});

describe("centeredTooltipTop", () => {
  it("centres on the pointer", () => {
    expect(centeredTooltipTop(300, 100, 8, 600)).toBe(250);
  });

  it("clamps to the top and the bottom", () => {
    expect(centeredTooltipTop(20, 100, 8, 600)).toBe(8);
    expect(centeredTooltipTop(590, 100, 8, 600)).toBe(500);
  });

  it("keeps the top when the tooltip is taller than the room", () => {
    expect(centeredTooltipTop(100, 500, 8, 300)).toBe(8);
  });
});

describe("touch tooltip", () => {
  const geometry = { graphLeft: 40, graphWidth: 600, tooltipWidth: 130 };
  const clearance = TOOLTIP_SIDE_GAP + 130 + TOOLTIP_EDGE_MARGIN;

  it("goes to the half of the graph opposite the finger", () => {
    expect(chooseTouchSide({ ...geometry, spanLeft: 80, spanRight: 80 })).toBe("right");
    expect(chooseTouchSide({ ...geometry, spanLeft: 500, spanRight: 500 })).toBe("left");
  });

  it("keeps its side while it still clears the finger and the highlighted instant", () => {
    const x = 40 + 600 - clearance; // last x where the right side clears
    expect(chooseTouchSide({ ...geometry, spanLeft: x, spanRight: x, previous: "right" })).toBe("right");
    expect(chooseTouchSide({ ...geometry, spanLeft: x + 1, spanRight: x + 1, previous: "right" })).toBe("left");
  });

  it("keeps the left side the same way", () => {
    const x = 40 + clearance;
    expect(chooseTouchSide({ ...geometry, spanLeft: x, spanRight: x, previous: "left" })).toBe("left");
    expect(chooseTouchSide({ ...geometry, spanLeft: x - 1, spanRight: x - 1, previous: "left" })).toBe("right");
  });

  it("clears a highlighted instant far from the finger", () => {
    expect(chooseTouchSide({ ...geometry, spanLeft: 250, spanRight: 540, previous: "right" })).toBe("left");
  });

  it("takes the half opposite the finger when neither side clears", () => {
    const narrow = { graphLeft: 40, graphWidth: 200, tooltipWidth: 130 };
    expect(chooseTouchSide({ ...narrow, spanLeft: 120, spanRight: 120 })).toBe("right");
    expect(chooseTouchSide({ ...narrow, spanLeft: 160, spanRight: 160 })).toBe("left");
  });

  it("pins the tooltip to the edge of the graph on its side", () => {
    expect(touchTooltipAnchor("right", 40, 300)).toEqual({ anchorX: 40 + 300 - TOOLTIP_EDGE_MARGIN, anchorEdge: "right" });
    expect(touchTooltipAnchor("left", 40, 300)).toEqual({ anchorX: 40 + TOOLTIP_EDGE_MARGIN, anchorEdge: "left" });
  });

  it("caps the width at half the graph, never below the minimum", () => {
    expect(touchTooltipMaxWidth(600)).toBe(300);
    expect(touchTooltipMaxWidth(280)).toBe(TOUCH_TOOLTIP_MIN_WIDTH);
  });
});
