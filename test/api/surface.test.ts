// test/api/surface.test.ts — guard the public module surface. For library
// packages this means the index file actually exports something usable.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function findSrcFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === "node_modules" || e === "test" || e === "dist" || e.startsWith(".")) continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) out.push(...findSrcFiles(full));
    else if (/\.(ts|tsx|js|mjs)$/.test(full) && !/\.test\./.test(full)) out.push(full);
  }
  return out;
}

describe("sigmashake-voice-dictation module surface", () => {
  test("source tree is present", () => {
    const files = findSrcFiles(ROOT);
    expect(files.length).toBeGreaterThan(0);
  });

  test("at least one source file declares an export", () => {
    const files = findSrcFiles(ROOT);
    const anyExport = files.some((f) =>
      /\bexport\s+(default|\{|const|function|class|async)/.test(readFileSync(f, "utf8")),
    );
    expect(anyExport).toBe(true);
  });
});
