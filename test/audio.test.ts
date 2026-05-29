import { describe, expect, test } from "bun:test";
import {
  concatChunks,
  downsampleTo16kMono,
  mixToMono,
  rmsLevel,
  WHISPER_SAMPLE_RATE,
} from "../src/audio";

describe("downsampleTo16kMono", () => {
  test("passes through 16 kHz unchanged", () => {
    const input = new Float32Array([0, 0.5, -0.5, 1]);
    expect(downsampleTo16kMono(input, WHISPER_SAMPLE_RATE)).toBe(input);
  });
  test("halves length from 32 kHz", () => {
    const input = new Float32Array(32_000).fill(0.25);
    const out = downsampleTo16kMono(input, 32_000);
    expect(out.length).toBe(16_000);
    expect(out[0]).toBeCloseTo(0.25, 5);
    expect(out[out.length - 1]).toBeCloseTo(0.25, 5);
  });
  test("48 kHz → 16 kHz keeps a third of the samples", () => {
    const out = downsampleTo16kMono(new Float32Array(48_000), 48_000);
    expect(out.length).toBe(16_000);
  });
  test("empty / bad rate", () => {
    expect(downsampleTo16kMono(new Float32Array(0), 48_000).length).toBe(0);
    expect(downsampleTo16kMono(new Float32Array([1]), 0).length).toBe(0);
  });
});

describe("mixToMono", () => {
  test("averages channels", () => {
    const l = new Float32Array([1, 0, -1]);
    const r = new Float32Array([0, 0, 1]);
    const m = mixToMono([l, r]);
    expect(Array.from(m)).toEqual([0.5, 0, 0]);
  });
  test("single channel returned as-is", () => {
    const c = new Float32Array([0.3]);
    expect(mixToMono([c])).toBe(c);
  });
  test("no channels", () => {
    expect(mixToMono([]).length).toBe(0);
  });
});

describe("rmsLevel", () => {
  test("constant amplitude", () => {
    expect(rmsLevel(new Float32Array(100).fill(0.5))).toBe(500);
  });
  test("silence", () => {
    expect(rmsLevel(new Float32Array(100))).toBe(0);
  });
  test("clamps to 1000", () => {
    expect(rmsLevel(new Float32Array(10).fill(5))).toBe(1000);
  });
});

describe("concatChunks", () => {
  test("joins buffers in order", () => {
    const out = concatChunks([
      new Float32Array([1, 2]),
      new Float32Array([3]),
      new Float32Array([4, 5]),
    ]);
    expect(Array.from(out)).toEqual([1, 2, 3, 4, 5]);
  });
  test("empty", () => {
    expect(concatChunks([]).length).toBe(0);
  });
});
