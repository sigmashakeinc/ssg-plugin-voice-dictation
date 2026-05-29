# sigmashake-voice-dictation

SSG dashboard plugin: **local Whisper voice-to-text** with a settable hotkey.
Press your hotkey, speak, press again — the words are transcribed on your machine
by the **same Whisper model SigmaShake Voice ships** (`ggml-large-v3-turbo-q5_0`)
running through whisper.cpp compiled to WebAssembly. No cloud, no API key, no
Rust. The transcript can be turned into a `.rules` governance file by the
deterministic template matcher.

Voice Dictation is a **standalone, hub-distributed plugin** — it is **not**
bundled into SSG. Users opt in from the marketplace:

```bash
ssg plugins install voice-dictation
```

Once installed it serves a full page at `/plugins/voice-dictation/`, contributes
a "Voice Dictation" entry to the dashboard sidebar (Tools section), and — because
SigmaShake Desktop embeds the SSG dashboard — appears in Desktop automatically.

## What it does

1. **Activate** — press the hotkey (default `PageDown`, fully configurable) or
   click *start dictation*. The hotkey works anywhere in the dashboard; inside
   SigmaShake Desktop it can be promoted to an OS-global hotkey.
2. **Transcribe** — microphone audio is captured, resampled to 16 kHz mono, and
   run through whisper.cpp WASM with the `large-v3-turbo` model. Entirely local.
3. **Use it** — the transcript lands in the editor; copy it, or feed it to the
   SSG core endpoint `/api/rules/dictate` and turn it into a complete `.rules`
   file (matched template, editable slots, preview, save).

## The model

Identical weights to SigmaShake Voice: **Whisper large-v3-turbo, 5-bit
quantized** (`ggml-large-v3-turbo-q5_0.bin`, ~547 MB). It is **not** bundled in
the plugin (the plugin-artifact cap is 50 MB) — it downloads once at runtime from
the same source and is cached in the browser (Cache API), exactly like SigmaShake
Voice's one-time model download. The whisper.cpp WASM *engine* (a few MB) ships
inside the plugin under `dist/whisper/`.

## Architecture

- **Zero runtime dependencies.** Vanilla TypeScript compiled to a single ES
  module by Bun. The whisper.cpp engine is WebAssembly (C/C++ → WASM), never Rust.
- **UI-only plugin** (SSG plugin contract v1). Rule matching/saving stays in SSG
  core behind `/api/rules/dictate*`; transcription runs client-side in the WASM
  engine. No server routes are added.
- **Single-threaded WASM.** SSG serves `/plugins/*` without COOP/COEP, so the
  engine must be a single-threaded build (no SharedArrayBuffer).
- **CSP.** The daemon serves `/plugins/*` with `'wasm-unsafe-eval'` and a
  `connect-src` that allows the model host (see `sigmashake-gov` router). This
  ships in **ssg 0.29.117**, hence the plugin's `min_ssg_version`.
- **Hotkey.** Captured layout-independently from `KeyboardEvent.code`, persisted
  in `localStorage`. In a plain browser it's an in-page `document` listener; in
  SigmaShake Desktop it lights up an OS-global hotkey when the desktop shell
  exposes `window.__SIGMASHAKE_DESKTOP__.hotkey` (forward-compatible contract).

## Layout

| Path                       | What it is                                          |
|----------------------------|-----------------------------------------------------|
| `plugin.toml`              | Plugin manifest — `ssg plugins build` reads this    |
| `src/main.ts`              | Entry point — state, UI, orchestration              |
| `src/whisper.ts`           | whisper.cpp WASM engine + model download/cache      |
| `src/audio.ts`             | Mic capture + 16 kHz mono resample (pure + tested)  |
| `src/hotkey.ts`            | Combo capture / match / format (pure + tested)      |
| `src/settings.ts`          | Persisted settings (pure merge + tested)            |
| `src/desktop.ts`           | SigmaShake Desktop global-hotkey bridge (optional)  |
| `src/index.html`           | Page shell mounted by the daemon                    |
| `src/styles.css`           | `vd-*` scoped styles                                |
| `scripts/fetch-wasm.ts`    | Stage the whisper.cpp WASM engine into `vendor/`    |
| `scripts/build.ts`         | Bun build → `dist/` (invoked by `plugin.toml`)      |
| `scripts/install-local.ts` | Side-load the built bundle into a local SSG daemon  |
| `test/`                    | Unit tests for the pure logic (`bun test`)          |

## Distribution

`plugin.toml` is the manifest source of truth. Stage the WASM engine first, then
the standard `ssg` plugin pipeline builds, signs, publishes, and installs it:

```bash
bun run fetch:wasm     # download whisper.cpp WASM into vendor/whisper/ (one-time)
ssg plugins build      # bundle src/ + dist/whisper/ → voice-dictation-<version>.tar.gz + signed plugin.json
ssg plugins publish    # build + GitHub release + open the hub submit form
ssg plugins install voice-dictation   # what end users run, once it is on the hub
```

The hub marketplace row is seeded by
`sigmashake-hub/migrations/041_seed_voice_dictation_plugin.sql` and refreshed for
the Whisper migration by `043_voice_dictation_whisper.sql`.

## Commands

| Command                  | What it does                                          |
|--------------------------|-------------------------------------------------------|
| `bun run fetch:wasm`     | Download the whisper.cpp WASM engine into `vendor/`   |
| `bun run build`          | Compile `src/` → `dist/` (same step `plugin.toml` runs) |
| `bun run install:local` | Build and side-load into the local SSG daemon         |
| `bun run test`           | Unit tests (`bun test`)                              |
| `bun run typecheck`      | `tsc --noEmit`                                        |
| `bun run clean`          | Remove build artifacts                                |

`bun run install:local` writes `plugin.json` + `.installed.json` straight into
`~/.sigmashake/plugins/voice-dictation/` (override with `SSG_PLUGINS_DIR`),
skipping the hub roundtrip and signature verification.

## Related

- SigmaShake Voice (`sigmashake-voice`) — the desktop app this dictation migrated
  from; source of the `ggml-large-v3-turbo-q5_0` model.
- Server endpoints `/api/rules/dictate*` live in `sigmashake-gov` (SSG core).
- Plugin authoring docs — <https://docs.sigmashake.com/plugins/getting-started>.
