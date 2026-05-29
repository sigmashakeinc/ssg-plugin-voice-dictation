// Side-load the built plugin into ~/.sigmashake/plugins/voice-dictation/
//
// The hub-driven install flow (`/api/json/plugins/install`) requires an
// Ed25519-signed tarball published at a real artifact_url. For local
// development we skip the hub roundtrip and write plugin.json + .installed.json
// directly. The SSG plugin registry scans on-disk and picks up any directory
// that has both files.
//
// plugin.json's `artifact_*` fields must satisfy the format validators in
// `sigmashake-gov/src/server/plugins/types.ts` even though they aren't
// re-verified for installs that didn't go through the hub:
//   - artifact_sha256: 64 lowercase hex chars  → real SHA-256 of the artifact-shaped tarball
//   - artifact_signature, signing_fingerprint: any lowercase hex string
//   - artifact_url:    must start with https://
//
// Run this AFTER `bun run build`.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = join(import.meta.dir, "..");
const distDir = join(root, "dist");
if (!existsSync(distDir)) {
  console.error(`dist/ not found at ${distDir}. Run 'bun run build' first.`);
  process.exit(1);
}

const pluginId = "voice-dictation";
const version = "0.1.0";
const installRoot = process.env["SSG_PLUGINS_DIR"]
  ? resolve(process.env["SSG_PLUGINS_DIR"])
  : join(homedir(), ".sigmashake", "plugins");
const installDir = join(installRoot, pluginId);
const installedDistDir = join(installDir, "dist");

if (existsSync(installDir)) {
  console.log(`removing existing ${installDir}`);
  rmSync(installDir, { recursive: true, force: true });
}

mkdirSync(installedDistDir, { recursive: true });

function copyRecursive(srcPath: string, destPath: string): void {
  const s = statSync(srcPath);
  if (s.isDirectory()) {
    mkdirSync(destPath, { recursive: true });
    for (const entry of readdirSync(srcPath)) {
      copyRecursive(join(srcPath, entry), join(destPath, entry));
    }
  } else {
    copyFileSync(srcPath, destPath);
  }
}

console.log(`copying dist/ → ${installedDistDir}`);
for (const entry of readdirSync(distDir)) {
  copyRecursive(join(distDir, entry), join(installedDistDir, entry));
}

const appJsBytes = readFileSync(join(installedDistDir, "app.js"));
const hasher = new Bun.CryptoHasher("sha256");
hasher.update(appJsBytes);
const appJsSha = hasher.digest("hex");

const manifest = {
  id: pluginId,
  version,
  name: "Voice Dictation",
  description:
    "Local Whisper voice-to-text (large-v3-turbo via whisper.cpp WASM) with a settable hotkey. Dictate in the dashboard or SigmaShake Desktop; turn the transcript into a complete .rules file.",
  entry: "index.html",
  // Placeholder hub URLs — set to the real values once the plugin is published.
  artifact_url: `https://hub.sigmashake.com/plugins/${pluginId}-v${version}.tar.gz`,
  artifact_sha256: appJsSha,
  artifact_signature: "00",
  signing_fingerprint: "00",
  min_ssg_version: "0.29.117",
  nav: [
    {
      label: "Voice Dictation",
      path: `/plugins/${pluginId}/`,
      section: "tools",
      order: 25,
    },
  ],
  icon: "🎙",
};

writeFileSync(join(installDir, "plugin.json"), JSON.stringify(manifest, null, 2));
console.log(`wrote ${join(installDir, "plugin.json")}`);

const installRecord = {
  id: pluginId,
  version,
  installed_at: new Date().toISOString(),
  source_pack_id: null,
  source_repo:
    "https://github.com/sigmashakeinc/sigmashake-mono/tree/main/sigmashake-voice-dictation",
  content_hash: appJsSha,
  signing_fingerprint: "00",
  enabled: true,
  category: "productivity",
  author_github: "sigmashakeinc",
  homepage_url: "https://docs.sigmashake.com/plugins/getting-started",
  repo_url: "https://github.com/sigmashakeinc/sigmashake-mono/tree/main/sigmashake-voice-dictation",
};

writeFileSync(join(installDir, ".installed.json"), JSON.stringify(installRecord, null, 2));
console.log(`wrote ${join(installDir, ".installed.json")}`);

console.log(`\n✓ Plugin '${pluginId}' installed at ${installDir}`);
console.log(`  Restart the SSG daemon or call invalidatePluginRegistry()`);
console.log(`  to surface the plugin in /api/json/plugins.`);
