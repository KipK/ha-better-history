import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactiveControllerHost } from "lit";
import { HaBetterHistory } from "../src/ha-better-history.js";
import { DataController } from "../src/controllers/data-controller.js";
import {
  currentSourcePoint,
  fetchHistory,
  type HistoryPoint,
  type HistorySeries,
  type HistorySource
} from "../src/data/history.js";
import {
  buildChartData,
  buildGraphGroups,
  stateRanges,
  xFor,
  type RenderableSeries
} from "../src/render/chart.js";
import type { BetterHistoryLineMode } from "../src/types/config.js";
import type { HomeAssistant } from "../src/types/ha.js";

const HOUR = 60 * 60 * 1000;
const START = new Date("2026-01-01T00:00:00Z");
const END = new Date("2026-01-01T18:00:00Z");
const at = (hours: number): number => START.getTime() + hours * HOUR;
const lu = (hours: number): number => at(hours) / 1000;

function hassFixture(state = "20", lastUpdatedHours = 17): HomeAssistant {
  const time = new Date(at(lastUpdatedHours)).toISOString();

  return {
    states: {
      "sensor.room": {
        entity_id: "sensor.room",
        state,
        attributes: { unit_of_measurement: "°C", status: { detail: { reason: "warming" } } },
        last_changed: time,
        last_updated: time
      }
    },
    callService: async () => {}
  };
}

function historyHass(states: Array<Record<string, unknown>>, current = hassFixture()): HomeAssistant {
  return { ...current, callWS: (async () => ({ "sensor.room": states })) as HomeAssistant["callWS"] };
}

const numericSource: HistorySource = {
  id: "state:sensor.room",
  kind: "entity_state",
  entityId: "sensor.room",
  label: "Room",
  valueType: "number",
  unit: "°C"
};

const reasonSource: HistorySource = {
  id: "attr:sensor.room:status.detail.reason",
  kind: "entity_attribute",
  entityId: "sensor.room",
  label: "Reason",
  path: ["status", "detail", "reason"],
  valueType: "string"
};

function renderable(points: HistoryPoint[], extra: Partial<RenderableSeries> = {}): RenderableSeries {
  return {
    id: "state:sensor.room", entity: "sensor.room", label: "Room", color: "blue", unit: "°C",
    scaleGroupKey: "temperature", scaleMode: "auto", scalePreference: "auto", lineMode: "stair",
    lineWidth: "2", showPoints: false, pointRadius: 2.5, valueType: "number",
    points,
    ...extra
  };
}

function chart(points: HistoryPoint[], bounds: { start: number; end: number }, lineMode: BetterHistoryLineMode = "stair") {
  const input = renderable(points, { lineMode });

  return buildGraphGroups(buildChartData([input], [input], bounds))[0];
}

/** Splits SVG path data into subpaths of [x, y] pairs. */
function subpaths(path: string): Array<Array<[number, number]>> {
  return path.split("M").filter((part) => part.trim() !== "").map((part) =>
    part.trim().split(" ").map((pair) => pair.split(",").map(Number) as [number, number])
  );
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("absent values in fetched history", () => {
  it("ends a text attribute value at the time it becomes null", async () => {
    const states = [
      { a: { status: { detail: { reason: "warming" } } }, lu: lu(1) },
      { a: { status: { detail: { reason: null } } }, lu: lu(3) },
      { a: { status: {} }, lu: lu(9) }
    ];
    const [series] = await fetchHistory(historyHass(states), [reasonSource], START, END);

    expect(series.points).toEqual([
      { time: at(0), value: "warming" },
      { time: at(1), value: "warming" },
      { time: at(3), value: null }
    ]);

    const text = renderable(series.points, { id: reasonSource.id, valueType: "string" });
    const bounds = { start: at(0), end: at(18) };

    expect(stateRanges(text, bounds)).toEqual([
      { start: at(0), end: at(1), value: "warming" },
      { start: at(1), end: at(3), value: "warming" }
    ]);

    const [segment, ...others] = buildGraphGroups(buildChartData([text], [text], bounds))[0].segments;
    expect(others).toEqual([]);
    expect(segment.x + segment.width).toBeCloseTo(xFor(at(3), bounds), 5);
  });

  it("ends a numeric value at an unavailable state and collapses repeated absent states", async () => {
    const states = [
      { s: "20", lu: lu(1) },
      { s: "21", lu: lu(2) },
      { s: "unavailable", lu: lu(3) },
      { s: "unknown", lu: lu(4) },
      { s: "unavailable", lu: lu(5) },
      { s: "22", lu: lu(6) },
      { s: "not a number", lu: lu(7) },
      { s: "unavailable", lu: lu(8) }
    ];
    const [series] = await fetchHistory(historyHass(states), [numericSource], START, END);

    expect(series.points).toEqual([
      { time: at(0), value: 20 },
      { time: at(1), value: 20 },
      { time: at(2), value: 21 },
      { time: at(3), value: null },
      { time: at(6), value: 22 },
      { time: at(7), value: null }
    ]);
  });

  it("starts a series whose first states are absent at its first value", async () => {
    const states = [
      { s: "unavailable", lu: lu(0) },
      { s: "unknown", lu: lu(1) },
      { s: "20", lu: lu(2) }
    ];
    const [series] = await fetchHistory(historyHass(states), [numericSource], START, END);

    expect(series.points).toEqual([
      { time: at(2), value: 20 },
      { time: END.getTime(), value: 20 }
    ]);
  });

  it("keeps no point and no current-state fallback when every recorded state is absent", async () => {
    const states = [{ s: "unavailable", lu: lu(1) }, { s: "unknown", lu: lu(2) }];
    const [series] = await fetchHistory(historyHass(states, hassFixture("20")), [numericSource], START, END);

    expect(series.points).toEqual([]);
  });

  it("does not read a state fetched without attributes as an absent attribute", async () => {
    const states = [
      { s: "on", a: { status: { detail: { reason: "warming" } } }, lu: lu(1) },
      { s: "on", lu: lu(2) },
      { s: "on", a: { status: { detail: { reason: "idle" } } }, lu: lu(3) }
    ];
    const [series] = await fetchHistory(historyHass(states), [reasonSource], START, END);

    expect(series.points.map((point) => point.value)).not.toContain(null);
  });
});

describe("absent values in numeric rendering", () => {
  const bounds = { start: 0, end: 4000 };

  it("stops the stair line at the gap and keeps the gap out of the scale", () => {
    const group = chart([{ time: 0, value: 20 }, { time: 1000, value: 21 }, { time: 2000, value: null }], bounds);
    const [line] = group.lines;
    const [run, ...rest] = subpaths(line.path);

    expect(rest).toEqual([]);
    expect(Math.max(...run.map(([x]) => x))).toBeCloseTo(xFor(2000, bounds), 1);
    expect(line.endX).toBeCloseTo(xFor(2000, bounds), 1);
    expect(group.scale?.min).toBeGreaterThan(10);
  });

  it("draws one subpath per run of values in stair and line modes", () => {
    const points = [
      { time: 0, value: 20 },
      { time: 1000, value: 21 },
      { time: 2000, value: null },
      { time: 3000, value: 22 }
    ];

    for (const mode of ["stair", "line"] as const) {
      const runs = subpaths(chart(points, bounds, mode).lines[0].path);

      expect(runs).toHaveLength(2);
      expect(runs[0].at(-1)?.[0]).toBeCloseTo(xFor(2000, bounds), 1);
      expect(runs[1][0][0]).toBeCloseTo(xFor(3000, bounds), 1);
    }
  });

  it("ends columns at the gap", () => {
    const group = chart([{ time: 0, value: 20 }, { time: 1000, value: 21 }, { time: 2000, value: null }], bounds, "column");
    const last = group.columns[group.columns.length - 1];

    expect(group.columns).toHaveLength(2);
    expect(last.x + last.width).toBeCloseTo(xFor(2000, bounds), 1);
  });

  it("draws nothing from viewStart when the state active before it is absent", () => {
    const points = [{ time: 0, value: 30 }, { time: 1000, value: null }, { time: 5000, value: 22 }];
    const view = { start: 2000, end: 6000 };

    for (const mode of ["stair", "line", "column"] as const) {
      const group = chart(points, view, mode);
      const firstX = mode === "column" ? group.columns[0].x : subpaths(group.lines[0].path)[0][0][0];

      expect(firstX).toBeCloseTo(xFor(5000, view), 1);
      expect(group.scale?.max).toBeLessThan(30);
    }

    const text = renderable(
      [{ time: 0, value: "heat" }, { time: 1000, value: null }, { time: 5000, value: "idle" }],
      { valueType: "string" }
    );
    expect(stateRanges(text, view)).toEqual([{ start: 5000, end: 6000, value: "idle" }]);
  });

  it("keeps the value held up to a gap that lies after the view end", () => {
    const view = { start: 0, end: 2000 };
    const group = chart([{ time: 0, value: 20 }, { time: 3000, value: null }], view, "line");

    expect(group.lines[0].endX).toBeCloseTo(xFor(2000, view), 1);
  });
});

describe("absent values in live points", () => {
  function controllerWith(points: HistoryPoint[]): DataController {
    const host = { addController: () => {}, requestUpdate: () => {} } as unknown as ReactiveControllerHost;
    const controller = new DataController(host);
    controller.series = [{ source: numericSource, points }];

    return controller;
  }

  it("reads an unavailable current state as a gap point", () => {
    expect(currentSourcePoint(hassFixture("unavailable", 10), numericSource)).toEqual({ time: at(10), value: null });
  });

  it("merges an absent current value once as the start of a gap", () => {
    const controller = controllerWith([{ time: at(0), value: 20 }, { time: at(9), value: 20 }]);

    controller.updateLivePoints(hassFixture("unavailable", 10), [numericSource], START, END);
    expect(controller.series[0].points).toEqual([
      { time: at(0), value: 20 },
      { time: at(9), value: 20 },
      { time: at(10), value: null }
    ]);

    const merged = controller.series;
    controller.updateLivePoints(hassFixture("unknown", 11), [numericSource], START, END);
    expect(controller.series).toBe(merged);

    controller.updateLivePoints(hassFixture("23", 12), [numericSource], START, END);
    expect(controller.series[0].points.slice(-2)).toEqual([
      { time: at(10), value: null },
      { time: at(12), value: 23 }
    ]);
  });

  it("adds no gap to a series that has no value", () => {
    const controller = controllerWith([]);
    const before = controller.series;

    controller.updateLivePoints(hassFixture("unavailable", 10), [numericSource], START, END);
    expect(controller.series).toBe(before);
  });

  it("drops a gap left at the start of a rolling range", () => {
    const controller = controllerWith([{ time: at(0), value: 20 }, { time: at(1), value: null }]);

    controller.updateLivePoints(hassFixture("unavailable", 1), [numericSource], new Date(at(2)), END);
    expect(controller.series[0].points).toEqual([]);
  });
});

describe("absent values in imported data", () => {
  it("imports null values as gap points", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const component = new HaBetterHistory();
    const parse = (component as unknown as {
      _parseImportedSeries(items: unknown[]): { series: HistorySeries[] };
    })._parseImportedSeries.bind(component);
    const [imported] = parse([{
      id: "state:sensor.room",
      entityId: "sensor.room",
      label: "Room",
      valueType: "number",
      points: [
        { timestamp: "2026-01-01T00:00:00Z", value: null },
        { timestamp: "2026-01-01T01:00:00Z", value: 20 },
        { timestamp: "2026-01-01T02:00:00Z", value: null }
      ]
    }]).series;

    expect(imported.points).toEqual([{ time: at(1), value: 20 }, { time: at(2), value: null }]);
  });
});
