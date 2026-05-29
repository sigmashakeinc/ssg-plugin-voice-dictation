import { describe, expect, test } from "bun:test";
import { DEFAULT_HOTKEY } from "../src/hotkey";
import { DEFAULT_SETTINGS, mergeSettings } from "../src/settings";

describe("mergeSettings", () => {
  test("empty input yields defaults", () => {
    expect(mergeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings({}).hotkey).toBe(DEFAULT_HOTKEY);
  });
  test("normalises the hotkey", () => {
    expect(mergeSettings({ hotkey: "shift+ctrl+KeyD" }).hotkey).toBe("Ctrl+Shift+KeyD");
  });
  test("ignores wrong-typed fields", () => {
    expect(mergeSettings({ autoInsert: "yes" as unknown as boolean }).autoInsert).toBe(
      DEFAULT_SETTINGS.autoInsert,
    );
    expect(mergeSettings({ hotkey: "" }).hotkey).toBe(DEFAULT_HOTKEY);
  });
  test("carries valid overrides", () => {
    const s = mergeSettings({
      language: "es",
      autoInsert: false,
      deviceId: "mic-1",
      modelUrl: "https://example.com/model.bin",
    });
    expect(s.language).toBe("es");
    expect(s.autoInsert).toBe(false);
    expect(s.deviceId).toBe("mic-1");
    expect(s.modelUrl).toBe("https://example.com/model.bin");
  });
  test("blank modelUrl collapses to null", () => {
    expect(mergeSettings({ modelUrl: "" }).modelUrl).toBeNull();
  });
});
