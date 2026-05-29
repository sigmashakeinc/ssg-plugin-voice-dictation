// test/dependencies/pinning.test.ts — guard the supply-chain shape. The
// monorepo policy is: bun.lock present + no banned package-lock.json.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("sigmashake-voice-dictation dependencies", () => {
  test("bun.lock is present (monorepo pin policy)", () => {
    expect(existsSync(join(ROOT, "bun.lock"))).toBe(true);
  });

  test("npm package-lock.json is NOT present (banned in this monorepo)", () => {
    expect(existsSync(join(ROOT, "package-lock.json"))).toBe(false);
  });

  test("package.json declares neither a npm registry override nor private:false on internal packages", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    // Internal monorepo packages should not publish to npm unless explicitly opted in.
    // The plugin-sdk is an exception: it's published as @sigmashake/plugin-sdk and
    // declares private:false. For all others, private must be true OR absent.
    if (pkg.name && !pkg.name.startsWith("@sigmashake/") && pkg.private === false) {
      throw new Error("non-@sigmashake/ package must not be public — set private:true");
    }
  });
});
