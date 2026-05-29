// Fetch the whisper.cpp WASM engine into vendor/whisper/. Run once before
// `bun run build`. The build stages these files into dist/whisper/ so they ship
// inside the plugin tarball; the Whisper *model* is downloaded separately at
// runtime (see src/whisper.ts).
//
// Two files are required, produced by an emscripten build of whisper.cpp:
//
//   whisper.js    — MODULARIZE glue exposing a global `createWhisperModule`
//                   factory (EXPORT_NAME=createWhisperModule, ENVIRONMENT=web)
//   whisper.wasm  — the compiled module (single-threaded; no SharedArrayBuffer,
//                   because SSG serves /plugins/* without COOP/COEP)
//
// Build it from whisper.cpp (one-time, on a machine with emsdk) with embind
// bindings that export init / full_default / FS_createDataFile, e.g.:
//
//   emcc ... -sMODULARIZE=1 -sEXPORT_NAME=createWhisperModule \
//        -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=512MB \
//        -sEXPORTED_RUNTIME_METHODS=FS_createDataFile,ccall,cwrap \
//        --bind -o whisper.js
//
// then host whisper.js + whisper.wasm on the SigmaShake downloads CDN. This
// script downloads them from there (override with WHISPER_WASM_BASE).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dest = join(root, "vendor", "whisper");

const BASE =
  process.env["WHISPER_WASM_BASE"] ?? "https://download.sigmashake.com/voice/wasm/latest";
const FILES = ["whisper.js", "whisper.wasm"];

async function download(url: string, out: string): Promise<void> {
  process.stdout.write(`→ ${url}\n`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  writeFileSync(out, bytes);
  console.log(`  wrote ${out} (${(bytes.byteLength / 1_048_576).toFixed(2)} MB)`);
}

mkdirSync(dest, { recursive: true });
try {
  for (const f of FILES) {
    await download(`${BASE}/${f}`, join(dest, f));
  }
  console.log("\n✓ whisper.cpp WASM engine staged in vendor/whisper/");
  console.log("  Run `bun run build` to bundle it into dist/whisper/.");
} catch (e) {
  console.error(`\n✗ fetch failed: ${e instanceof Error ? e.message : e}`);
  console.error(
    "  Set WHISPER_WASM_BASE to a host serving whisper.js + whisper.wasm,\n" +
      "  or build the engine from whisper.cpp (see the header of this file).",
  );
  process.exit(1);
}
