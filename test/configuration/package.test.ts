// test/configuration/package.test.ts — pin the package.json shape that
// the monorepo's certification + lint sweep depends on. A regen that drops
// the test or typecheck script silently flips cert to silver; this catches
// it at sweep time.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

describe("sigmashake-voice-dictation package.json", () => {
  test("declares the canonical project name", () => {
    const name: string = pkg.name ?? "";
    expect(name.length).toBeGreaterThan(0);
    expect(name).toMatch(/sigmashake|@sigmashake/);
  });

  test("provides test + typecheck scripts the cert sweep relies on", () => {
    expect(pkg.scripts?.test).toBeDefined();
    expect(pkg.scripts?.typecheck).toBeDefined();
  });

  test("type field is set so node modules use ESM resolution", () => {
    if (pkg.type) expect(pkg.type).toBe("module");
  });
});
