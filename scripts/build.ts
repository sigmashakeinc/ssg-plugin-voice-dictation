// Build the voice-dictation plugin into dist/.
//
// Produces: dist/{index.html, app.js, app.css, whisper/*}
// — app.js:     Bun.build of src/main.ts (bundles every imported module), ESM, minified
// — app.css:    src/styles.css (no preprocessing)
// — index.html: copied from src/index.html with no transformation
// — whisper/*:  whisper.cpp WASM engine copied from vendor/whisper/ (staged by
//               `bun run fetch:wasm`). Absent in CI/source-only builds — the
//               UI loads but dictation reports the engine is unstaged.
//
// `ssg plugins build` runs this (plugin.toml [build] command) then tars the
// whole dist/ — so whatever lands in dist/whisper/ ships in the artifact. The
// Whisper *model* is NOT bundled (547 MB > the 50 MB plugin cap); it is fetched
// once at runtime and cached.

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const srcDir = join(root, "src");
const distDir = join(root, "dist");
const vendorWhisper = join(root, "vendor", "whisper");

mkdirSync(distDir, { recursive: true });

console.log("building app.js...");
const result = await Bun.build({
  entrypoints: [join(srcDir, "main.ts")],
  outdir: distDir,
  target: "browser",
  format: "esm",
  minify: true,
  naming: { entry: "app.js" },
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(`  → ${join(distDir, "app.js")}`);

console.log("copying app.css...");
copyFileSync(join(srcDir, "styles.css"), join(distDir, "app.css"));
console.log(`  → ${join(distDir, "app.css")}`);

console.log("copying index.html...");
copyFileSync(join(srcDir, "index.html"), join(distDir, "index.html"));
console.log(`  → ${join(distDir, "index.html")}`);

console.log("staging whisper.cpp WASM engine...");
if (existsSync(vendorWhisper)) {
  const dest = join(distDir, "whisper");
  mkdirSync(dest, { recursive: true });
  let count = 0;
  let bytes = 0;
  for (const name of readdirSync(vendorWhisper)) {
    const from = join(vendorWhisper, name);
    const st = statSync(from);
    if (st.isFile()) {
      copyFileSync(from, join(dest, name));
      count++;
      bytes += st.size;
    }
  }
  console.log(
    `  → staged ${count} file(s) into dist/whisper/ (${(bytes / 1_048_576).toFixed(1)} MB)`,
  );
} else {
  console.warn(
    "  ! vendor/whisper/ missing — run `bun run fetch:wasm` to bundle the\n" +
      "    Whisper engine. The plugin builds, but dictation is unavailable\n" +
      "    until the WASM engine is staged.",
  );
}

// Report SHA-256 of app.js for parity with the workspace plugin build script.
const appJs = await Bun.file(join(distDir, "app.js")).arrayBuffer();
const hash = new Bun.CryptoHasher("sha256").update(appJs).digest("hex");
console.log(`\napp.js sha256: ${hash}`);
