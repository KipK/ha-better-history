import { afterEach, describe, expect, it, vi } from "vitest";
import { HaBetterHistory } from "../src/ha-better-history.js";

const OFFSET_PROPERTY = "--better-history-surface-header-offset";

interface Internals {
  _observedChartSurface: unknown;
  _surfaceHeaderContentHeight: number;
  _chartSurfaceConstrained: boolean;
  _syncChartSurfaceSize(rawHeight: number): void;
  _syncSurfaceHeaderOffset(headerHeight: number): void;
}

/** Minimal stand-in for `.chart-surface` with a given border-box height and graphs height. */
function fakeSurface(surfaceHeight: number, graphsHeight: number) {
  const properties = new Map<string, string>();
  const graphs = { offsetHeight: graphsHeight, querySelectorAll: () => [] };
  const surface = {
    style: {
      getPropertyValue: (name: string) => properties.get(name) ?? "",
      setProperty: (name: string, value: string) => { properties.set(name, value); },
      removeProperty: (name: string) => { properties.delete(name); },
    },
    getBoundingClientRect: () => ({ height: surfaceHeight }),
    querySelector: (selector: string) => (selector === ".chart-graphs" ? graphs : null),
    querySelectorAll: () => [],
  };
  return { surface, properties, graphs };
}

function setup(surfaceHeight: number, graphsHeight: number) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  const component = new HaBetterHistory();
  const { surface, properties, graphs } = fakeSurface(surfaceHeight, graphsHeight);
  Object.defineProperty(component, "renderRoot", { value: { querySelector: () => surface } });
  const internals = component as unknown as Internals;
  internals._observedChartSurface = surface;
  return { internals, properties, graphs };
}

afterEach(() => vi.unstubAllGlobals());

describe("surface header offset", () => {
  it("reserves room for the header once the graphs fill the surface", () => {
    const { internals, properties, graphs } = setup(800, 600);
    // The header is measured while few graphs leave empty room above them: a small offset is enough.
    internals._surfaceHeaderContentHeight = 120;
    internals._syncSurfaceHeaderOffset(120);
    expect(properties.get(OFFSET_PROPERTY)).toBe("60px");

    // More graphs arrive and fill the surface; the header itself did not change size.
    graphs.offsetHeight = 820;
    internals._syncChartSurfaceSize(800);

    expect(internals._chartSurfaceConstrained).toBe(true);
    expect(properties.get(OFFSET_PROPERTY)).toBe("130px");
  });

  it("keeps the default padding when there is no header", () => {
    const { internals, properties } = setup(800, 820);
    internals._syncChartSurfaceSize(800);
    expect(properties.has(OFFSET_PROPERTY)).toBe(false);
  });
});
