import { describe, expect, it } from "vitest";
import { attributeSource, selectableAttributeSource } from "../src/data/history.js";
import { resolveConfig } from "../src/data/resolve-config.js";
import type { HassEntity, HomeAssistant } from "../src/types/ha.js";

function entity(attributes: Record<string, unknown>): HassEntity {
  return { entity_id: "climate.room", state: "heat", attributes };
}

function hassFixture(attributes: Record<string, unknown>): HomeAssistant {
  return { states: { "climate.room": entity(attributes) } } as unknown as HomeAssistant;
}

describe("attributeSource", () => {
  it("types a numeric string as a number", () => {
    expect(attributeSource(entity({ level: "12" }), ["level"])?.valueType).toBe("number");
  });

  it.each([[""], [null]])("gives no typed source for the empty value %j", (value) => {
    expect(attributeSource(entity({ running: value }), ["running"])).toBeUndefined();
  });

  it("never types a blank string as a number", () => {
    expect(attributeSource(entity({ running: "  " }), ["running"])?.valueType).toBe("string");
  });
});

describe("selectableAttributeSource", () => {
  it.each([[""], ["  "], [null]])("offers the empty value %j as a string source", (value) => {
    const source = selectableAttributeSource(entity({ running: value }), ["running"]);

    expect(source).toMatchObject({
      id: "attr:climate.room:running",
      kind: "entity_attribute",
      path: ["running"],
      valueType: "string"
    });
  });

  it("keeps the type of a typed value", () => {
    expect(selectableAttributeSource(entity({ level: 12 }), ["level"])?.valueType).toBe("number");
    expect(selectableAttributeSource(entity({ running: "fan" }), ["running"])?.valueType).toBe("string");
  });

  it("offers neither objects, lists nor missing attributes", () => {
    const item = entity({ nested: { a: 1 }, list: [1, 2] });

    expect(selectableAttributeSource(item, ["nested"])).toBeUndefined();
    expect(selectableAttributeSource(item, ["list"])).toBeUndefined();
    expect(selectableAttributeSource(item, ["missing"])).toBeUndefined();
  });
});

describe("resolved series of an attribute that goes empty", () => {
  function resolved(running: unknown) {
    return resolveConfig({
      hass: hassFixture({ running }),
      config: { series: [{ entity: "climate.room", attribute: "running" }] }
    }).series[0]!;
  }

  it("keeps its value type and scale group", () => {
    const active = resolved("fan");

    for (const value of ["", "  ", null]) {
      expect(resolved(value).valueType).toBe(active.valueType);
      expect(resolved(value).scaleGroupKey).toBe(active.scaleGroupKey);
    }
  });
});
