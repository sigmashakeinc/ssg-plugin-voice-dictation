// test/integration/wiring.test.ts — cross-file integration sanity. Reads
// every source file as text and asserts the contracts they collectively
// have to honor for the bundle to even reach its runtime.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function collect(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === "node_modules" || e === "test" || e === "dist" || e === "build" || e.startsWith("."))
      continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (/\.(ts|tsx|js|mjs)$/.test(full) && !/\.test\./.test(full)) out.push(full);
  }
  return out;
}

describe("sigmashake-voice-dictation integration — module wiring", () => {
  const files = collect(ROOT);

  test("source tree is non-trivial", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  test("every import is from a package, a relative path, or a runtime-reserved scheme", () => {
    // Catches a regression where an import accidentally references an absolute
    // local path (e.g., /home/user/...), which would break inside a container
    // or another contributor's checkout.
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      const imports = text.matchAll(/from\s+["']([^"']+)["']/g);
      for (const m of imports) {
        const p = m[1];
        if (p.startsWith(".") || p.startsWith("/")) {
          if (p.startsWith("/")) offenders.push(`${f}: ${p}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("no file double-declares the same top-level export name", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      const names = [
        ...text.matchAll(/export\s+(?:const|function|class|async\s+function)\s+([A-Za-z0-9_$]+)/g),
      ].map((m) => m[1]);
      const seen = new Set<string>();
      const dups = new Set<string>();
      for (const n of names) {
        if (seen.has(n)) dups.add(n);
        seen.add(n);
      }
      if (dups.size > 0) offenders.push(`${f}: ${[...dups].join(",")}`);
    }
    expect(offenders).toEqual([]);
  });
});
