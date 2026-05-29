// Local Whisper speech-to-text via whisper.cpp compiled to WebAssembly.
//
// This is the SAME model SigmaShake Voice (sigmashake-voice) ships:
// `ggml-large-v3-turbo-q5_0.bin` (Whisper large-v3-turbo, 5-bit quantized).
// We reuse the model *weights* but run inference through whisper.cpp's WASM
// build (C/C++ → WebAssembly) — no Rust, no native binary — so the exact same
// transcription works in the SSG dashboard webview and in SigmaShake Desktop.
//
// The ~547 MB model is far over the 50 MB plugin-artifact cap, so it is NOT
// bundled: it is downloaded once at runtime and cached via the Cache API
// (keyed by URL), exactly like SigmaShake Voice's one-time model download.
// The whisper.cpp WASM glue + binary ARE bundled in dist/whisper/ (a few MB),
// staged by `scripts/fetch-wasm.ts`.
//
// CSP: the SSG daemon serves /plugins/* with 'wasm-unsafe-eval' and a
// connect-src that allows the model host (see sigmashake-gov router.ts). The
// build is single-threaded (no SharedArrayBuffer) because plugin responses are
// not cross-origin isolated (no COOP/COEP).

/** Canonical model — identical file to sigmashake-voice/scripts/fetch-model.sh. */
export const MODEL_NAME = "ggml-large-v3-turbo-q5_0.bin";
export const DEFAULT_MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`;

const MODEL_CACHE = "voice-dictation-models";
const GLUE_PATH = "whisper/whisper.js";
const GLUE_DIR = "whisper/";

export type EngineStage =
  | "idle"
  | "fetching-model"
  | "loading-engine"
  | "ready"
  | "transcribing"
  | "error";

/** Minimal contract the emscripten/whisper.cpp MODULARIZE build must satisfy.
 *  Produced by `scripts/fetch-wasm.ts` (EXPORT_NAME=createWhisperModule). */
interface WhisperModule {
  FS_createDataFile(
    parent: string,
    name: string,
    data: Uint8Array,
    canRead: boolean,
    canWrite: boolean,
  ): void;
  /** Loads the model file already written to the FS; returns an instance id. */
  init(modelPath: string): number;
  /** Transcribes 16 kHz mono f32 PCM synchronously; returns the transcript. */
  transcribe(instance: number, audio: Float32Array, lang: string, translate: boolean): string;
}

type WhisperFactory = (opts: {
  print?: (line: string) => void;
  printErr?: (line: string) => void;
  locateFile?: (path: string) => string;
}) => Promise<WhisperModule>;

declare global {
  interface Window {
    createWhisperModule?: WhisperFactory;
  }
}

function injectScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-whisper-glue]`);
    if (existing) {
      resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.dataset["whisperGlue"] = "1";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`failed to load whisper glue at ${src}`));
    document.head.appendChild(s);
  });
}

async function openModelCache(): Promise<Cache | null> {
  try {
    if (typeof caches === "undefined") return null;
    return await caches.open(MODEL_CACHE);
  } catch {
    return null;
  }
}

type ProgressFn = (fraction: number, receivedBytes: number) => void;

/** Fetch the model bytes, preferring the Cache API; reports download progress. */
export async function fetchModelBytes(url: string, onProgress: ProgressFn): Promise<Uint8Array> {
  const cache = await openModelCache();
  if (cache) {
    const hit = await cache.match(url);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      onProgress(1, buf.byteLength);
      return buf;
    }
  }

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);

  const total = Number(res.headers.get("Content-Length") ?? 0);
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress(1, buf.byteLength);
    if (cache) await cache.put(url, new Response(buf)).catch(() => undefined);
    return buf;
  }

  const parts: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value);
      received += value.byteLength;
      onProgress(total > 0 ? received / total : 0, received);
    }
  }
  const bytes = new Uint8Array(received);
  let off = 0;
  for (const p of parts) {
    bytes.set(p, off);
    off += p.byteLength;
  }
  onProgress(1, received);
  if (cache) {
    await cache.put(url, new Response(bytes)).catch(() => undefined);
  }
  return bytes;
}

/** True once the model has been downloaded and cached. */
export async function isModelCached(url: string): Promise<boolean> {
  const cache = await openModelCache();
  if (!cache) return false;
  return (await cache.match(url)) !== undefined;
}

export interface WhisperEngineOptions {
  modelUrl?: string;
  onStage?: (stage: EngineStage) => void;
  onProgress?: ProgressFn;
}

/**
 * Drives whisper.cpp WASM end to end: download/cache the model, load the WASM
 * engine, and transcribe 16 kHz mono float32 PCM to text. Single instance per
 * page; `transcribe` serializes calls.
 */
export class WhisperEngine {
  private module: WhisperModule | null = null;
  private instance = 0;
  private readonly modelUrl: string;
  private readonly onStage: (stage: EngineStage) => void;
  private readonly onProgress: ProgressFn;
  private initPromise: Promise<void> | null = null;

  constructor(opts: WhisperEngineOptions = {}) {
    this.modelUrl = opts.modelUrl || DEFAULT_MODEL_URL;
    this.onStage = opts.onStage ?? (() => undefined);
    this.onProgress = opts.onProgress ?? (() => undefined);
  }

  get ready(): boolean {
    return this.module !== null && this.instance !== 0;
  }

  /** Idempotent: download model + spin up WASM. Safe to call repeatedly. */
  async ensureReady(): Promise<void> {
    if (this.ready) return;
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch((err) => {
        this.initPromise = null; // allow retry after a failure
        this.onStage("error");
        throw err;
      });
    }
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    this.onStage("fetching-model");
    const modelBytes = await fetchModelBytes(this.modelUrl, this.onProgress);

    this.onStage("loading-engine");
    await injectScript(GLUE_PATH);
    const factory = window.createWhisperModule;
    if (!factory) {
      throw new Error("whisper WASM not staged — run `bun run fetch:wasm` then rebuild the plugin");
    }
    const mod = await factory({
      locateFile: (path: string) => `${GLUE_DIR}${path}`,
      printErr: () => undefined,
    });
    mod.FS_createDataFile("/", MODEL_NAME, modelBytes, true, true);
    const instance = mod.init(MODEL_NAME);
    if (!instance) throw new Error("whisper init failed (bad model file?)");
    this.module = mod;
    this.instance = instance;
    this.onStage("ready");
  }

  /** Transcribe 16 kHz mono float32 PCM. Returns clean transcript text. */
  async transcribe(pcm16k: Float32Array, language = "en"): Promise<string> {
    await this.ensureReady();
    const mod = this.module;
    if (!mod || !this.instance) throw new Error("whisper engine not ready");
    this.onStage("transcribing");
    try {
      const lang = language === "auto" ? "auto" : language;
      const text = mod.transcribe(this.instance, pcm16k, lang, false);
      this.onStage("ready");
      return text.replace(/\s+/g, " ").trim();
    } catch (e) {
      this.onStage("error");
      throw e instanceof Error ? e : new Error(String(e));
    }
  }
}
