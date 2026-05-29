import { describe, expect, test } from "bun:test";
import { DEFAULT_MODEL_URL, MODEL_NAME } from "../src/whisper";

describe("model identity", () => {
  test("uses the same ggml-large-v3-turbo-q5_0 weights as SigmaShake Voice", () => {
    expect(MODEL_NAME).toBe("ggml-large-v3-turbo-q5_0.bin");
    expect(DEFAULT_MODEL_URL).toContain("ggml-large-v3-turbo-q5_0.bin");
    expect(DEFAULT_MODEL_URL.startsWith("https://")).toBe(true);
  });
});
