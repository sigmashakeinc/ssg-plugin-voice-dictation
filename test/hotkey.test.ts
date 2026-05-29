import { describe, expect, test } from "bun:test";
import {
  comboFromEvent,
  eventMatchesCombo,
  formatComboForDisplay,
  normalizeCombo,
  toElectrobunAccelerator,
} from "../src/hotkey";

function ev(
  code: string,
  mods: Partial<{ ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }> = {},
) {
  return {
    code,
    key: code,
    ctrlKey: mods.ctrl ?? false,
    altKey: mods.alt ?? false,
    shiftKey: mods.shift ?? false,
    metaKey: mods.meta ?? false,
  };
}

describe("comboFromEvent", () => {
  test("bare key", () => {
    expect(comboFromEvent(ev("PageDown"))).toBe("PageDown");
    expect(comboFromEvent(ev("F9"))).toBe("F9");
  });
  test("with modifiers in canonical order", () => {
    expect(comboFromEvent(ev("KeyD", { shift: true, ctrl: true }))).toBe("Ctrl+Shift+KeyD");
    expect(comboFromEvent(ev("KeyK", { meta: true }))).toBe("Meta+KeyK");
  });
  test("modifier-only press returns null", () => {
    expect(comboFromEvent(ev("ShiftLeft", { shift: true }))).toBeNull();
    expect(comboFromEvent(ev("ControlRight", { ctrl: true }))).toBeNull();
  });
});

describe("normalizeCombo", () => {
  test("reorders + canonicalises modifier aliases", () => {
    expect(normalizeCombo("shift+ctrl+KeyD")).toBe("Ctrl+Shift+KeyD");
    expect(normalizeCombo("cmd+KeyK")).toBe("Meta+KeyK");
    expect(normalizeCombo("option+alt+F2")).toBe("Alt+F2");
  });
});

describe("eventMatchesCombo", () => {
  test("matches regardless of stored spelling", () => {
    expect(eventMatchesCombo(ev("KeyD", { ctrl: true, shift: true }), "shift+ctrl+KeyD")).toBe(
      true,
    );
    expect(eventMatchesCombo(ev("PageDown"), "PageDown")).toBe(true);
  });
  test("rejects a different combo", () => {
    expect(eventMatchesCombo(ev("KeyD", { ctrl: true }), "Ctrl+Shift+KeyD")).toBe(false);
    expect(eventMatchesCombo(ev("PageUp"), "PageDown")).toBe(false);
  });
  test("empty combo never matches", () => {
    expect(eventMatchesCombo(ev("PageDown"), "")).toBe(false);
  });
});

describe("formatComboForDisplay", () => {
  test("humanises codes", () => {
    expect(formatComboForDisplay("Ctrl+Shift+KeyD")).toBe("Ctrl+Shift+D");
    expect(formatComboForDisplay("PageDown")).toBe("PgDn");
    expect(formatComboForDisplay("F9")).toBe("F9");
    expect(formatComboForDisplay("Digit1")).toBe("1");
  });
  test("unset", () => {
    expect(formatComboForDisplay("")).toBe("Unset");
  });
});

describe("toElectrobunAccelerator", () => {
  test("maps modifiers + keys to Electron accelerators", () => {
    expect(toElectrobunAccelerator("Ctrl+Shift+KeyD")).toBe("CommandOrControl+Shift+D");
    expect(toElectrobunAccelerator("Meta+KeyK")).toBe("CommandOrControl+K");
    expect(toElectrobunAccelerator("PageDown")).toBe("PageDown");
    expect(toElectrobunAccelerator("F9")).toBe("F9");
  });
});
