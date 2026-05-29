# sigmashake-voice-dictation — Agent Guide

SSG dashboard plugin: **local Whisper voice-to-text with a settable hotkey**.
Press the hotkey, speak, press again — audio is transcribed on-device by the
**same model SigmaShake Voice ships** (`ggml-large-v3-turbo-q5_0`) via whisper.cpp
compiled to WebAssembly (no Rust, no native sidecar). The transcript can be fed to
the deterministic template matcher to produce a `.rules` file. Distributed as a
standalone hub plugin — not bundled in SSG core. Shows in the SSG dashboard and,
because SigmaShake Desktop embeds that dashboard, in Desktop too.

## Quick map

| Topic | File |
|---|---|
| Plugin manifest | `plugin.toml` — source of truth for id, version, nav |
| Entry point / UI | `src/main.ts` — state machine, render, orchestration |
| Whisper engine | `src/whisper.ts` — whisper.cpp WASM + model download/cache |
| Audio capture | `src/audio.ts` — mic + 16 kHz mono resample (pure fns tested) |
| Hotkey | `src/hotkey.ts` — combo capture/match/format (pure fns tested) |
| Settings | `src/settings.ts` — localStorage persistence (pure merge tested) |
| Desktop bridge | `src/desktop.ts` — optional OS-global hotkey via Electrobun |
| Page shell | `src/index.html` — mounted by the SSG daemon |
| Styles | `src/styles.css` — `vd-*` scoped classes |
| WASM fetch | `scripts/fetch-wasm.ts` — stage the engine into `vendor/whisper/` |
| Build script | `scripts/build.ts` — Bun build + stage WASM → `dist/` |
| Local install | `scripts/install-local.ts` — side-load into a local daemon |
| Agent CLI | `tools/voice-dictation-cli.ts` |
| MCP server | `tools/voice-dictation-mcp.ts` |
| Unit tests | `test/` — `bun test` (hotkey, audio, whisper, settings) |

## Commands

| Command | Purpose |
|---|---|
| `bun run fetch:wasm` | Download the whisper.cpp WASM engine into `vendor/whisper/` (one-time) |
| `bun run build` | Bundle `src/main.ts` → `dist/app.js`, copy HTML/CSS, stage `dist/whisper/` |
| `bun run test` | Unit tests for the pure logic (`bun test`) |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run install:local` | Side-load the built plugin into a running local SSG daemon |
| `bun run clean` | Remove `dist/` |

## The Whisper model

`ggml-large-v3-turbo-q5_0.bin` — identical weights to `sigmashake-voice`
(see its `scripts/fetch-model.sh`), ~547 MB. It is **NOT** bundled (50 MB plugin
cap); `src/whisper.ts` downloads it once at runtime from `DEFAULT_MODEL_URL` and
caches it via the Cache API (override per-user via the settings `modelUrl`). Only
the whisper.cpp WASM glue + binary (a few MB) ship in the tarball, under
`dist/whisper/`, staged by `scripts/fetch-wasm.ts`.

## SSG core endpoints this plugin drives

Transcription is fully client-side (WASM); the *rules* flow still calls SSG core
routes (same origin) — these live in `sigmashake-gov`, not here:

- `GET /api/rules/dictate/templates` — list rule templates with slot schemas.
- `POST /api/rules/dictate` — run the deterministic matcher on transcript text.
- `POST /api/rules/dictate/save` — write the matched rule to disk.

Mutating calls carry the `X-SigmaShake-Token` CSRF header (from
`window.__SSG_PLUGIN_CONFIG__` or `<meta name="ssg-csrf">`).

## Architecture

- **Zero runtime dependencies.** Vanilla TS → single ES module via Bun. The
  whisper.cpp engine is WebAssembly (C/C++), never Rust.
- **Single-threaded WASM.** `/plugins/*` is served without COOP/COEP, so the
  engine must be built without pthreads/SharedArrayBuffer.
- **Plugin CSP.** The daemon serves `/plugins/*` with `'wasm-unsafe-eval'`,
  `worker-src 'self' blob:`, and a `connect-src` that allows the model host —
  scoped to plugin routes in `sigmashake-gov/src/server/router.ts`
  (`addSecurityHeaders`, `isPluginRoute`). Build the WASM with
  `-sDYNAMIC_EXECUTION=0` so `'wasm-unsafe-eval'` (not `'unsafe-eval'`) suffices.
- **Hotkey.** Layout-independent (`KeyboardEvent.code`), persisted in
  localStorage. Browser: in-page `document` keydown. Desktop: promotes to an
  OS-global hotkey if `window.__SIGMASHAKE_DESKTOP__.hotkey` is present.
- **UI-only plugin (contract v1).** No server routes; rule matching/saving stay
  in SSG core.

## Distribution and install flow

1. `bun run fetch:wasm` → `vendor/whisper/{whisper.js,whisper.wasm}`
2. `ssg plugins build` → runs `scripts/build.ts`, tars `dist/` (incl. `whisper/`),
   signs, emits `plugin.json`
3. `ssg plugins publish dist/` → GitHub release + hub submit form
4. Users: `ssg plugins install voice-dictation` → daemon serves `/plugins/voice-dictation/`
5. Hub seed: `sigmashake-hub/migrations/041_seed_voice_dictation_plugin.sql`;
   Whisper refresh: `043_voice_dictation_whisper.sql`

## Constraints

- **`plugin.toml` is the manifest source of truth.** Keep in sync with the hub
  seed/refresh migrations.
- **Do not add server logic here** — matching/saving stays in SSG core.
- **Zero runtime deps.** `dependencies` must stay empty in `package.json`. The
  WASM engine is a vendored static asset, not an npm dep.
- **`min_ssg_version` = 0.29.117** — the version that ships the plugin-CSP
  relaxation. Older daemons block the WASM/model fetch.
- **`build.ts` must tolerate a missing `vendor/whisper/`** (CI/source-only builds,
  e.g. `sigmashake-e2e`) — it warns and still emits the UI bundle.

## Gotchas

- The CSRF token (`SSG_CSRF_TOKEN`) must match the daemon's current token, or the
  rules-dictate calls 403. Restart the daemon or read `<meta name="ssg-csrf">`.
- First dictation downloads ~547 MB (the model) — cached thereafter. The model is
  not in the tarball; only the WASM engine is.
- Without `bun run fetch:wasm`, the plugin builds and renders but dictation reports
  the engine is unstaged. Transcription needs the staged WASM.
- The OS-global hotkey only activates inside SigmaShake Desktop builds that inject
  `window.__SIGMASHAKE_DESKTOP__.hotkey`; otherwise the in-page hotkey is used.

## Agent CLI

`tools/voice-dictation-cli.ts` is a zero-dependency headless control surface over
the SSG rules-dictation flow. Exposed as the `sigmashake-voice-dictation` bin.

| Subcommand | Purpose |
|---|---|
| `voice-dictation-cli templates` | list the rule templates |
| `voice-dictation-cli match --text "<input>" [--template <id>]` | run the deterministic matcher on text |
| `voice-dictation-cli save --name <name> --preview <rules>` | write the matched rule file |
| `voice-dictation-cli --help` | Usage |

Config via env: `SSG_BASE_URL` (default `http://127.0.0.1:7901`), `SSG_CSRF_TOKEN`
(required for `match` and `save`). All commands print JSON to stdout.

## MCP server

`tools/voice-dictation-mcp.ts` is a hand-rolled stdio MCP server (JSON-RPC 2.0
over newline-delimited stdio), zero dependencies, Bun only. It surfaces the
plugin's rule-dictation function to AI agents headlessly. Register it:

    { "mcpServers": { "voice-dictation":
        { "command": "bun", "args": ["tools/voice-dictation-mcp.ts"] } } }

Tools (read-only — it never writes a rule file):

| Tool | Purpose |
|------|---------|
| `list_dictation_templates` | the rule templates the matcher can fill |
| `dictate_rule` | match plain-English text to a template; returns a DSL preview |

Like the CLI, it is a thin front over the same SSG core routes (`SSG_BASE_URL`,
default `http://127.0.0.1:7901`; `SSG_TOKEN` when the daemon requires it).
