import { afterEach, describe, expect, it, vi } from "vitest";
import { HaBetterHistory } from "../src/ha-better-history.js";
import {
  currentSourcePoint,
  fetchHistory,
  sourceSetLoadSignature,
  type HistorySource
} from "../src/data/history.js";
import { normalizeMultiplier } from "../src/data/format.js";
import { resolveConfig, resolvedSeriesToSource } from "../src/data/resolve-config.js";
import { buildRuntimeSnapshotSeries } from "../src/data/runtime-config-snapshot.js";
import type { HomeAssistant } from "../src/types/ha.js";
import type { HistorySeries } from "../src/data/history.js";

const START = new Date("2026-01-01T00:00:00Z");
const END = new Date("2026-01-01T06:00:00Z");

function hassFixture(extra: Partial<HomeAssistant> = {}): HomeAssistant {
  return {
    states: {
      "sensor.rate": {
        entity_id: "sensor.rate",
        state: "0.5",
        attributes: { unit_of_measurement: "1/min", coefficient: 0.25, mode: "auto" },
        last_changed: "2026-01-01T05:00:00Z",
        last_updated: "2026-01-01T05:00:00Z"
      }
    },
    callService: async () => {},
    ...extra
  };
}

function source(extra: Partial<HistorySource> = {}): HistorySource {
  return {
    id: "state:sensor.rate",
    kind: "entity_state",
    entityId: "sensor.rate",
    label: "Rate",
    valueType: "number",
    ...extra
  };
}

function historyHass(states: Array<Record<string, unknown>>): HomeAssistant {
  return hassFixture({ callWS: (async () => ({ "sensor.rate": states })) as HomeAssistant["callWS"] });
}

const RAW_STATES = [
  { s: "0.5", lu: Date.parse("2026-01-01T01:00:00Z") / 1000 },
  { s: "1", lu: Date.parse("2026-01-01T02:00:00Z") / 1000 },
  { s: "unavailable", lu: Date.parse("2026-01-01T03:00:00Z") / 1000 }
];

afterEach(() => { vi.unstubAllGlobals(); });

describe("normalizeMultiplier", () => {
  it.each([[60], [1 / 60], [-2]])("keeps %j", (value) => {
    expect(normalizeMultiplier(value)).toBe(value);
  });

  it.each([[undefined], [0], [1], [Number.NaN], [Infinity], ["60"], [null], [true], [{}]])("ignores %j", (value) => {
    expect(normalizeMultiplier(value)).toBeUndefined();
  });
});

describe("series multiplier in fetched history", () => {
  it("scales numeric history points", async () => {
    const [series] = await fetchHistory(historyHass(RAW_STATES), [source({ multiplier: 60 })], START, END);
    const values = series.points.map((point) => point.value);

    expect(values).toContain(30);
    expect(values).toContain(60);
    expect(values).not.toContain(0.5);
  });

  it("scales attribute values and leaves strings untouched", async () => {
    const states = [
      { a: { coefficient: 0.25, mode: "auto" }, lu: Date.parse("2026-01-01T01:00:00Z") / 1000 },
      { a: { coefficient: 0.5, mode: "eco" }, lu: Date.parse("2026-01-01T02:00:00Z") / 1000 }
    ];
    const numeric = source({ id: "attr:sensor.rate:coefficient", kind: "entity_attribute", path: ["coefficient"], multiplier: 60 });
    const text = source({ id: "attr:sensor.rate:mode", kind: "entity_attribute", path: ["mode"], valueType: "string", multiplier: 60 });
    const [scaled, untouched] = await fetchHistory(historyHass(states), [numeric, text], START, END);

    expect(scaled.points.map((point) => point.value)).toEqual(expect.arrayContaining([15, 30]));
    expect(untouched.points.map((point) => point.value)).toEqual(expect.arrayContaining(["auto", "eco"]));
  });

  it.each([[0], [Number.NaN], ["60"], [undefined]])("ignores the invalid multiplier %j", async (multiplier) => {
    const [series] = await fetchHistory(
      historyHass(RAW_STATES),
      [source({ multiplier: multiplier as unknown as number })],
      START,
      END
    );

    expect(series.points.map((point) => point.value)).toContain(0.5);
  });

  it("keeps accumulated raw states unscaled for another source of the same entity", async () => {
    const [scaled, plain] = await fetchHistory(
      historyHass(RAW_STATES),
      [source({ multiplier: 60 }), source({ id: "state:sensor.rate#plain", multiplier: undefined })],
      START,
      END
    );

    expect(scaled.points.map((point) => point.value)).toContain(30);
    expect(plain.points.map((point) => point.value)).toContain(0.5);
  });

  it("uses a negative multiplier as is", async () => {
    const [series] = await fetchHistory(historyHass(RAW_STATES), [source({ multiplier: -2 })], START, END);

    expect(series.points.map((point) => point.value)).toContain(-1);
  });
});

describe("series multiplier in live points", () => {
  it("scales the current state point", () => {
    expect(currentSourcePoint(hassFixture(), source({ multiplier: 60 }))?.value).toBe(30);
    expect(currentSourcePoint(hassFixture(), source())?.value).toBe(0.5);
  });

  it("scales the current attribute point and ignores invalid multipliers", () => {
    const attribute = source({ id: "attr:sensor.rate:coefficient", kind: "entity_attribute", path: ["coefficient"] });

    expect(currentSourcePoint(hassFixture(), { ...attribute, multiplier: 60 })?.value).toBe(15);
    expect(currentSourcePoint(hassFixture(), { ...attribute, multiplier: 0 })?.value).toBe(0.25);
  });

  it("scales the fallback point used when the range has no state", async () => {
    const [series] = await fetchHistory(historyHass([]), [source({ multiplier: 60 })], START, END);

    expect(series.points.map((point) => point.value)).toEqual([30, 30]);
  });
});

describe("series multiplier in the load signature", () => {
  it("changes with the multiplier", () => {
    expect(sourceSetLoadSignature([source({ multiplier: 60 })])).not.toBe(sourceSetLoadSignature([source()]));
    expect(sourceSetLoadSignature([source({ multiplier: 60 })])).not.toBe(sourceSetLoadSignature([source({ multiplier: 30 })]));
  });

  it("is unchanged without an effective multiplier", () => {
    const baseline = sourceSetLoadSignature([source()]);

    expect(baseline).toBe(JSON.stringify(["state:sensor.rate", "number"]));
    for (const multiplier of [1, 0, Number.NaN, undefined]) {
      expect(sourceSetLoadSignature([source({ multiplier })])).toBe(baseline);
    }
  });

  it("ignores presentation fields", () => {
    expect(sourceSetLoadSignature([source({ multiplier: 60, unit: "1/h", decimals: 1 })]))
      .toBe(sourceSetLoadSignature([source({ multiplier: 60 })]));
  });
});

describe("series multiplier in the resolved configuration", () => {
  function resolved(multiplier: unknown) {
    return resolveConfig({
      hass: hassFixture(),
      config: { series: [{ entity: "sensor.rate", multiplier: multiplier as number }] }
    }).series[0];
  }

  it("flows from SeriesConfig to the history source", () => {
    expect(resolved(60).multiplier).toBe(60);
    expect(resolvedSeriesToSource(resolved(60)).multiplier).toBe(60);
  });

  it.each([[undefined], [0], [1], [Number.NaN], ["60"]])("resolves %j to no multiplier", (multiplier) => {
    expect(resolved(multiplier).multiplier).toBeUndefined();
    expect(resolvedSeriesToSource(resolved(multiplier)).multiplier).toBeUndefined();
  });
});

describe("series multiplier in the runtime snapshot", () => {
  const input = {
    targetSources: [],
    selectedSources: [] as HistorySource[],
    pendingSources: [],
    removedConfigSourceIds: [],
    scalePreferences: {}
  };

  it("keeps the multiplier of configured series", () => {
    const series = buildRuntimeSnapshotSeries({ ...input, config: { series: [{ entity: "sensor.rate", multiplier: 60 }] } });

    expect(series[0].multiplier).toBe(60);
  });

  it("carries the multiplier of picker-added sources and omits invalid ones", () => {
    const series = buildRuntimeSnapshotSeries({
      ...input,
      selectedSources: [
        source({ multiplier: 1 / 60 }),
        source({ id: "state:sensor.other", entityId: "sensor.other", multiplier: 0 })
      ]
    });

    expect(series[0].multiplier).toBe(1 / 60);
    expect(series[1]).not.toHaveProperty("multiplier");
  });
});

describe("series multiplier and imported data", () => {
  it("does not scale imported points and ignores a multiplier field in the file", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const component = new HaBetterHistory();
    const parse = (component as unknown as {
      _parseImportedSeries(items: unknown[]): { series: HistorySeries[] };
    })._parseImportedSeries.bind(component);
    const item = {
      id: "state:sensor.rate",
      entityId: "sensor.rate",
      label: "Rate",
      valueType: "number",
      multiplier: 60,
      points: [{ timestamp: "2026-01-01T01:00:00Z", value: 30 }]
    };
    const [imported] = parse([item]).series;

    expect(imported.points[0].value).toBe(30);
    expect(imported.source.multiplier).toBeUndefined();
  });
});
