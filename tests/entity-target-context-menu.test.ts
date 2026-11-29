import { afterEach, describe, expect, it, vi } from "vitest";
import { entityTargetChipFromEvent, renderEntityPicker, type EntityPickerRenderOpts } from "../src/ui/entity-picker.js";
import type { TemplateResult } from "lit";

function eventWithPath(...path: unknown[]): Pick<Event, "composedPath"> {
  return { composedPath: () => path as EventTarget[] };
}

function chip(type: string, itemId: unknown): HTMLElement {
  return {
    localName: "div",
    dataset: { targetType: type, targetId: itemId },
  } as unknown as HTMLElement;
}

describe("entity target context-menu chip resolution", () => {
  it("returns the host and itemId for an entity chip", () => {
    const host = chip("entity", "sensor.kitchen");

    expect(entityTargetChipFromEvent(eventWithPath(host))).toEqual({
      host,
      entityId: "sensor.kitchen",
    });
  });

  it.each(["device", "area", "floor", "label"])("ignores a %s chip", (type) => {
    expect(entityTargetChipFromEvent(eventWithPath(chip(type, "target-id")))).toBeUndefined();
  });

  it.each(["", "   ", 42, undefined])("ignores an invalid itemId: %j", (itemId) => {
    expect(entityTargetChipFromEvent(eventWithPath(chip("entity", itemId)))).toBeUndefined();
  });

  it("ignores a chip-like element with an incomplete contract", () => {
    const incomplete = { localName: "div", dataset: { targetId: "sensor.kitchen" } };

    expect(entityTargetChipFromEvent(eventWithPath(incomplete))).toBeUndefined();
  });

  it("finds the host after internal path elements", () => {
    const host = chip("entity", "sensor.kitchen");

    expect(entityTargetChipFromEvent(eventWithPath(
      { localName: "button" },
      { localName: "span", dataset: {} },
      host,
    ))?.host).toBe(host);
  });
});

function templates(value: unknown): TemplateResult[] {
  if (Array.isArray(value)) return value.flatMap(templates);
  if (!value || typeof value !== "object" || !("strings" in value) || !("values" in value)) return [];
  const template = value as TemplateResult;
  return [template, ...template.values.flatMap(templates)];
}

function nativePicker(opts: EntityPickerRenderOpts): TemplateResult {
  return templates(renderEntityPicker(opts)).find((template) => template.strings.join("").includes("<ha-target-picker"))!;
}

function targetChipRow(opts: EntityPickerRenderOpts): TemplateResult {
  return templates(renderEntityPicker(opts)).find((template) => template.strings.join("").includes("target-chip-row"))!;
}

function handler(template: TemplateResult, event: string): (value: unknown) => void {
  const index = template.strings.findIndex((part) => part.endsWith(`@${event}=`));
  return template.values[index] as (value: unknown) => void;
}

function options(): EntityPickerRenderOpts {
  const noop = () => {};
  return {
    menuOpen: false, entityPickerOpen: false, path: [], selectedSources: [], targetPickerReady: true,
    targetSelection: { entity_id: ["sensor.room"] },
    explicitTargetEntityIds: ["sensor.room"], loading: false, attributeSearch: "", getItems: () => [], getAdditionalItems: () => [],
    onEntityPickerOpened: noop, onEntityPickerClosed: noop, onEntitySelected: noop, onAttributeSearchChanged: noop,
    onSourceAdded: noop, onSourceRemoved: noop, onSourceDragStart: noop, onSourceDragOver: noop, onSourceDragEnd: noop,
    onSourceDrop: noop, onSourceSettingsOpen: noop, onSourceSettingsClose: noop, onSourceSettingsUnitChanged: noop,
    onSourceSettingsGroupChanged: noop, onBreadcrumbClick: noop, onCloseMenu: noop,
    onEntityActionsOpen: vi.fn(() => true),
  };
}

afterEach(() => vi.useRealTimers());

describe("native target picker add control", () => {
  it("always receives an empty value and merges the picked target into the selection", () => {
    const opts = { ...options(), onTargetSelectionChanged: vi.fn() };
    const picker = nativePicker(opts);
    const valueIndex = picker.strings.findIndex((part) => part.endsWith(".value="));
    expect(picker.values[valueIndex]).toEqual({});
    handler(picker, "value-changed")({ detail: { value: { area_id: "kitchen" } } });
    expect(opts.onTargetSelectionChanged).toHaveBeenCalledWith({ entity_id: ["sensor.room"], area_id: ["kitchen"] });
  });

  it("ignores a pick that is already selected", () => {
    const opts = { ...options(), onTargetSelectionChanged: vi.fn() };
    handler(nativePicker(opts), "value-changed")({ detail: { value: { entity_id: "sensor.room" } } });
    expect(opts.onTargetSelectionChanged).not.toHaveBeenCalled();
  });

  it("renders selected targets as local chips", () => {
    const opts = { ...options(), targetSelection: { entity_id: ["sensor.room"], device_id: ["dev1"] } };
    const row = targetChipRow(opts);
    const chips = templates(row).filter((template) => template.strings.join("").includes("data-target-type="));
    expect(chips.map((template) => template.values.slice(1, 3))).toEqual([["entity", "sensor.room"], ["device", "dev1"]]);
  });
});

describe("native entity ribbon touch settings", () => {
  it("opens on long press, survives rerender, and consumes the following click", () => {
    vi.useFakeTimers();
    const opts = options();
    const target = {};
    const host = { ...chip("entity", "sensor.room"), isConnected: true };
    const event = {
      ...eventWithPath(host), currentTarget: target, button: 0, pointerType: "touch", clientX: 10, clientY: 20,
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
    };
    handler(targetChipRow(opts), "pointerdown")(event);
    vi.advanceTimersByTime(560);
    expect(opts.onEntityActionsOpen).toHaveBeenCalledWith("sensor.room", host, event);
    const rerendered = targetChipRow(opts);
    const index = rerendered.strings.findIndex((part) => part.endsWith("@click="));
    const clickHandler = rerendered.values[index] as EventListenerObject & { capture: boolean };
    expect(clickHandler.capture).toBe(true);
    clickHandler.handleEvent(event as unknown as Event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it("cancels long press when the user scrolls, including across rerenders", () => {
    vi.useFakeTimers();
    const opts = options();
    const event = {
      ...eventWithPath({ ...chip("entity", "sensor.room"), isConnected: true }), currentTarget: {},
      button: 0, pointerType: "touch", clientX: 10, clientY: 20,
    };
    handler(targetChipRow(opts), "pointerdown")(event);
    handler(targetChipRow(opts), "pointermove")({ ...event, clientY: 40 });
    vi.advanceTimersByTime(1000);
    expect(opts.onEntityActionsOpen).not.toHaveBeenCalled();
  });

  it("offers clearable decimals for numeric sources and rejects invalid browser input", () => {
    const opts = { ...options(), sourceSettingsSourceId: "attr:sensor.room:value", sourceSettingsNumeric: true,
      sourceSettingsDecimals: 0, onSourceSettingsDecimalsChanged: vi.fn() };
    const field = templates(renderEntityPicker(opts)).find((template) => template.strings.join("").includes('type="number"'))!;
    expect(field.values).toContain("0");
    const change = handler(field, "change");
    change({ target: { value: "", validity: { valid: true } } });
    expect(opts.onSourceSettingsDecimalsChanged).toHaveBeenCalledWith("");
    change({ target: { value: "-1", validity: { valid: false } } });
    expect(opts.onSourceSettingsDecimalsChanged).toHaveBeenCalledOnce();
  });
});

describe("entity actions popover", () => {
  const hass = {
    states: { "sensor.room": { entity_id: "sensor.room", state: "19.4", attributes: { unit_of_measurement: "°C" } } },
  } as unknown as EntityPickerRenderOpts["hass"];

  function settingInputs(opts: EntityPickerRenderOpts): TemplateResult[] {
    return templates(renderEntityPicker(opts)).filter((template) => template.strings.join("").includes("source-settings-input"));
  }

  it("offers the unit prefilled with the entity unit, and the group, for a numeric entity", () => {
    const opts: EntityPickerRenderOpts = {
      ...options(), hass, entityActionsEntityId: "sensor.room", entityActionsUnit: "°C", entityActionsGroup: "indoor",
      onEntityDecimalsChanged: vi.fn(), onEntityUnitChanged: vi.fn(), onEntityGroupChanged: vi.fn(),
    };
    const [decimals, unit, group] = settingInputs(opts);
    expect(decimals.strings.join("")).toContain('type="number"');
    expect(unit.values).toContain("°C");
    expect(group.values).toContain("indoor");

    handler(unit, "change")({ target: { value: "°F" } });
    handler(group, "change")({ target: { value: "outdoor" } });
    expect(opts.onEntityUnitChanged).toHaveBeenCalledWith("sensor.room", "°F");
    expect(opts.onEntityGroupChanged).toHaveBeenCalledWith("sensor.room", "outdoor");
  });

  it("hides the settings when the entity is a configured series", () => {
    const opts: EntityPickerRenderOpts = { ...options(), hass, entityActionsEntityId: "sensor.room" };
    expect(settingInputs(opts)).toHaveLength(0);
  });
});
