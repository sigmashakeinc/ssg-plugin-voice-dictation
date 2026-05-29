//
// A standalone, hub-distributed SSG plugin served at /plugins/voice-dictation/.
// Dictation runs on the SAME local Whisper model as SigmaShake Voice
// (ggml-large-v3-turbo-q5_0) via whisper.cpp compiled to WebAssembly — no Rust,
// no native sidecar — so it works in the SSG dashboard AND in SigmaShake
// Desktop. A user-settable hotkey toggles recording; the transcript can be
// turned into a `.rules` governance file by the same deterministic matcher the
// plugin has always used (SSG core endpoints `/api/rules/dictate*`).
//
// Zero runtime deps. Vanilla TS bundled to a single ES module by Bun. The
// whisper.cpp WASM glue/binary ship in dist/whisper/ (staged by fetch-wasm.ts);
// the model is downloaded once at runtime and cached.

import { MicRecorder } from "./audio";
import { type DesktopHotkeyBridge, detectDesktopHotkeyBridge } from "./desktop";
import {
  comboFromEvent,
  eventMatchesCombo,
  formatComboForDisplay,
  toElectrobunAccelerator,
} from "./hotkey";
import { loadSettings, saveSettings, type VoiceSettings } from "./settings";
import { DEFAULT_MODEL_URL, type EngineStage, isModelCached, WhisperEngine } from "./whisper";

interface PluginConfig {
  id: string;
  port: number;
  token: string;
  origin: string;
}

declare global {
  interface Window {
    __SSG_PLUGIN_CONFIG__?: PluginConfig;
  }
}

interface DictateSlotMeta {
  name: string;
  label: string;
  required: boolean;
  placeholder: string;
}
interface DictateTemplateMeta {
  id: string;
  name: string;
  description: string;
  example: string;
  slots: DictateSlotMeta[];
}

interface RuleArgs {
  name: string;
  decision: string;
  target: string;
  field: string;
  operator: string;
  severity: string;
  priority: number;
  value: string;
  message: string;
  prompt?: string;
  substitute?: string;
}

interface MatchResponse {
  matched: boolean;
  transcript: string;
  templateId?: string;
  slots?: Record<string, string>;
  missingSlots?: string[];
  args?: RuleArgs;
  modifiers: { severity?: string; priority?: number; nameOverride?: string };
  score: number;
  alternatives: string[];
  preview?: string;
  previewError?: string;
}

interface State {
  templates: DictateTemplateMeta[];
  transcript: string;
  result: MatchResponse | null;
  matching: boolean;
  saving: boolean;
  saveErr: string;
  editedSlots: Record<string, string>;
  editedName: string;
  editedSeverity: string;
  editedPriority: number;
  status: { tone: "ok" | "err" | "warn"; message: string } | null;
  // Dictation engine + capture.
  settings: VoiceSettings;
  engineStage: EngineStage;
  modelProgress: number;
  modelReceived: number;
  modelCached: boolean;
  recording: boolean;
  level: number;
  capturingHotkey: boolean;
  globalHotkeyActive: boolean;
  devices: MediaDeviceInfo[];
}

const state: State = {
  templates: [],
  transcript: "",
  result: null,
  matching: false,
  saving: false,
  saveErr: "",
  editedSlots: {},
  editedName: "",
  editedSeverity: "error",
  editedPriority: 50,
  status: null,
  settings: loadSettings(),
  engineStage: "idle",
  modelProgress: 0,
  modelReceived: 0,
  modelCached: false,
  recording: false,
  level: 0,
  capturingHotkey: false,
  globalHotkeyActive: false,
  devices: [],
};

let engine: WhisperEngine | null = null;
let recorder: MicRecorder | null = null;
let desktopBridge: DesktopHotkeyBridge | null = null;

function modelUrl(): string {
  return state.settings.modelUrl || DEFAULT_MODEL_URL;
}

function csrfHeaders(): Record<string, string> {
  const cfg = window.__SSG_PLUGIN_CONFIG__;
  if (cfg?.token) return { "X-SigmaShake-Token": cfg.token };
  const meta = document.querySelector('meta[name="ssg-csrf"]') as HTMLMetaElement | null;
  if (meta?.content) return { "X-SigmaShake-Token": meta.content };
  return {};
}

function setStatus(tone: "ok" | "err" | "warn", message: string, ttlMs = 5_000): void {
  state.status = { tone, message };
  render();
  if (ttlMs > 0) {
    window.setTimeout(() => {
      if (state.status && state.status.message === message) {
        state.status = null;
        render();
      }
    }, ttlMs);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, unknown>> = {},
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === "class") node.className = String(value);
    else if (key === "dataset" && typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== undefined && v !== null) node.dataset[k] = String(v);
      }
    } else if (key.startsWith("on") && typeof value === "function") {
      const eventName = key.slice(2).toLowerCase();
      node.addEventListener(eventName, value as EventListener);
    } else if (key === "disabled") {
      if (value) (node as HTMLButtonElement | HTMLInputElement).disabled = true;
    } else if (key in node) {
      (node as unknown as Record<string, unknown>)[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

// ── Rules backend (unchanged SSG core endpoints) ──────────────────────────

async function loadTemplates(): Promise<void> {
  try {
    const r = await fetch("/api/rules/dictate/templates");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as { templates?: DictateTemplateMeta[] };
    state.templates = j.templates ?? [];
    render();
  } catch (e) {
    setStatus("err", `Failed to load templates: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function runMatch(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) {
    state.result = null;
    render();
    return;
  }
  state.matching = true;
  render();
  try {
    const r = await fetch("/api/rules/dictate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify({ transcript: trimmed }),
    });
    const j = (await r.json()) as MatchResponse;
    state.result = j;
    if (j.matched && j.slots) state.editedSlots = { ...j.slots };
    if (j.args) {
      state.editedName = j.args.name;
      state.editedSeverity = j.args.severity;
      state.editedPriority = j.args.priority;
    } else if (j.modifiers?.severity) {
      state.editedSeverity = j.modifiers.severity;
    }
  } catch (e) {
    setStatus("err", `Match failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    state.matching = false;
    render();
  }
}

async function rebuildFromEdits(): Promise<void> {
  if (!state.result?.templateId) return;
  state.matching = true;
  render();
  try {
    const r = await fetch("/api/rules/dictate", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify({
        templateId: state.result.templateId,
        slots: state.editedSlots,
        severity: state.editedSeverity,
        priority: state.editedPriority,
        name: state.editedName,
      }),
    });
    state.result = (await r.json()) as MatchResponse;
  } catch (e) {
    setStatus("err", `Rebuild failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    state.matching = false;
    render();
  }
}

async function save(overwrite = false): Promise<void> {
  if (!state.result?.args) return;
  state.saving = true;
  state.saveErr = "";
  render();
  try {
    const payload = {
      args: {
        ...state.result.args,
        name: state.editedName || state.result.args.name,
        severity: state.editedSeverity,
        priority: state.editedPriority,
      },
      overwrite,
    };
    const r = await fetch("/api/rules/dictate/save", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(payload),
    });
    const j = (await r.json()) as { ok?: boolean; error?: string };
    if (j.ok) {
      setStatus("ok", `Saved rule: ${payload.args.name}`);
      state.transcript = "";
      state.result = null;
      state.editedSlots = {};
      state.editedName = "";
    } else if (j.error === "exists" && !overwrite) {
      const ok = window.confirm(
        `A rule named "${payload.args.name}" already exists. Overwrite it?`,
      );
      if (ok) {
        await save(true);
        return;
      }
    } else {
      state.saveErr = j.error ?? "save failed";
    }
  } catch (e) {
    state.saveErr = e instanceof Error ? e.message : String(e);
  } finally {
    state.saving = false;
    render();
  }
}

// ── Whisper dictation ─────────────────────────────────────────────────────

function ensureEngine(): WhisperEngine {
  if (engine) return engine;
  let lastPct = -1;
  engine = new WhisperEngine({
    modelUrl: modelUrl(),
    onStage: (stage) => {
      state.engineStage = stage;
      render();
    },
    onProgress: (fraction, received) => {
      state.modelProgress = fraction;
      state.modelReceived = received;
      // The model is hundreds of MB — only repaint on whole-percent ticks.
      const pct = Math.floor(fraction * 100);
      if (pct !== lastPct) {
        lastPct = pct;
        render();
      }
    },
  });
  return engine;
}

async function downloadModel(): Promise<void> {
  try {
    await ensureEngine().ensureReady();
    state.modelCached = true;
    setStatus("ok", "Whisper model ready.");
  } catch (e) {
    setStatus("err", `Model load failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function startDictation(): Promise<void> {
  if (state.recording) return;
  try {
    recorder = new MicRecorder((level) => {
      state.level = level;
      paintLevel();
    });
    await recorder.start(state.settings.deviceId ?? undefined);
    state.recording = true;
    render();
    // Warm the engine while the user speaks so stop→text is fast.
    void ensureEngine()
      .ensureReady()
      .catch(() => undefined);
  } catch (e) {
    state.recording = false;
    recorder = null;
    setStatus("err", `Microphone error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function stopDictation(): Promise<void> {
  if (!state.recording || !recorder) return;
  state.recording = false;
  state.level = 0;
  render();
  let pcm: Float32Array;
  try {
    pcm = await recorder.stop();
  } finally {
    recorder = null;
  }
  if (pcm.length < 1_600) {
    setStatus("warn", "No speech captured — hold the hotkey while you talk.");
    return;
  }
  try {
    const text = await ensureEngine().transcribe(pcm, state.settings.language);
    if (!text) {
      setStatus("warn", "Whisper returned an empty transcript.");
      return;
    }
    if (state.settings.autoInsert) {
      appendTranscript(text);
    } else {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("ok", "Transcript copied to clipboard (auto-insert off).");
      } catch {
        appendTranscript(text);
      }
    }
  } catch (e) {
    setStatus("err", `Transcription failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function toggleDictation(): void {
  if (state.recording) void stopDictation();
  else void startDictation();
}

function appendTranscript(text: string): void {
  state.transcript = (state.transcript ? `${state.transcript} ${text}` : text).trim();
  render();
  const ta = document.getElementById("vd-transcript") as HTMLTextAreaElement | null;
  if (ta) {
    ta.focus();
    ta.selectionStart = ta.selectionEnd = ta.value.length;
  }
}

async function copyTranscript(): Promise<void> {
  if (!state.transcript) return;
  try {
    await navigator.clipboard.writeText(state.transcript);
    setStatus("ok", "Transcript copied to clipboard.");
  } catch {
    setStatus("warn", "Clipboard unavailable — select and copy manually.");
  }
}

// ── Hotkey wiring (in-page + optional Desktop global) ─────────────────────

function onDocKeydown(e: KeyboardEvent): void {
  if (state.capturingHotkey) return;
  // Don't steal the key while the user edits the hotkey field itself.
  if (eventMatchesCombo(e, state.settings.hotkey)) {
    e.preventDefault();
    toggleDictation();
  }
}

function startHotkeyCapture(): void {
  state.capturingHotkey = true;
  render();
  const capture = (e: KeyboardEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "Escape") {
      document.removeEventListener("keydown", capture, true);
      state.capturingHotkey = false;
      render();
      return;
    }
    const combo = comboFromEvent(e);
    if (!combo) return; // modifier-only — keep waiting
    document.removeEventListener("keydown", capture, true);
    state.capturingHotkey = false;
    state.settings = { ...state.settings, hotkey: combo };
    saveSettings(state.settings);
    render();
    void reRegisterDesktopHotkey();
  };
  document.addEventListener("keydown", capture, true);
}

async function reRegisterDesktopHotkey(): Promise<void> {
  if (!desktopBridge) return;
  try {
    await desktopBridge.unregisterGlobalHotkey();
    const accel = toElectrobunAccelerator(state.settings.hotkey);
    state.globalHotkeyActive = accel ? await desktopBridge.registerGlobalHotkey(accel) : false;
  } catch {
    state.globalHotkeyActive = false;
  }
  render();
}

async function initDesktopHotkey(): Promise<void> {
  desktopBridge = detectDesktopHotkeyBridge();
  if (!desktopBridge) return;
  desktopBridge.onGlobalHotkey(() => toggleDictation());
  await reRegisterDesktopHotkey();
}

// ── Rendering ─────────────────────────────────────────────────────────────

function paintLevel(): void {
  const bar = document.getElementById("vd-level-fill");
  if (bar) (bar as HTMLElement).style.width = `${Math.min(100, state.level / 10)}%`;
}

function stageLabel(): string {
  switch (state.engineStage) {
    case "fetching-model":
      return `Downloading model… ${Math.round(state.modelProgress * 100)}%`;
    case "loading-engine":
      return "Loading Whisper engine…";
    case "ready":
      return "Whisper ready";
    case "transcribing":
      return "Transcribing…";
    case "error":
      return "Engine error";
    default:
      return state.modelCached ? "Model downloaded" : "Model not downloaded";
  }
}

function renderDictationCard(): HTMLElement {
  const card = el("section", { class: "vd-card" });
  card.appendChild(el("h2", {}, "Dictation"));

  // Big record toggle + live level meter.
  const recRow = el("div", { class: "vd-rec-row" });
  recRow.appendChild(
    el(
      "button",
      {
        class: "vd-mic-button",
        dataset: { listening: String(state.recording) },
        onclick: () => toggleDictation(),
      },
      state.recording ? "● recording — stop" : "🎙 start dictation",
    ),
  );
  const meter = el("div", { class: "vd-level" });
  meter.appendChild(el("div", { id: "vd-level-fill", class: "vd-level-fill" }));
  recRow.appendChild(meter);
  card.appendChild(recRow);

  const hint = el(
    "div",
    { class: "vd-meta-line" },
    `Press `,
    el("kbd", { class: "vd-kbd" }, formatComboForDisplay(state.settings.hotkey)),
    ` anywhere to toggle dictation.`,
  );
  card.appendChild(hint);

  card.appendChild(el("div", { class: "vd-divider" }));

  // Hotkey config.
  const hkRow = el("div", { class: "vd-slot-row" });
  hkRow.appendChild(el("label", {}, "hotkey"));
  const hkBtn = el(
    "button",
    {
      class: "vd-button",
      dataset: { capturing: String(state.capturingHotkey) },
      onclick: () => startHotkeyCapture(),
    },
    state.capturingHotkey
      ? "Press a key… (Esc to cancel)"
      : formatComboForDisplay(state.settings.hotkey),
  );
  hkRow.appendChild(hkBtn);
  card.appendChild(hkRow);

  if (state.globalHotkeyActive) {
    card.appendChild(
      el(
        "div",
        { class: "vd-status", dataset: { tone: "ok" } },
        "OS-global hotkey active in SigmaShake Desktop.",
      ),
    );
  }

  // Model status + download.
  const modelRow = el("div", { class: "vd-slot-row" });
  modelRow.appendChild(el("label", {}, "model"));
  const modelBox = el("div", { class: "vd-model-box" });
  modelBox.appendChild(el("span", { class: "vd-meta-line" }, stageLabel()));
  const busy = state.engineStage === "fetching-model" || state.engineStage === "loading-engine";
  modelBox.appendChild(
    el(
      "button",
      {
        class: "vd-button",
        disabled: busy || state.engineStage === "ready",
        onclick: () => downloadModel(),
      },
      state.engineStage === "ready" ? "Ready" : "Download model",
    ),
  );
  modelRow.appendChild(modelBox);
  card.appendChild(modelRow);
  if (state.engineStage === "fetching-model") {
    const pbar = el("div", { class: "vd-level", style: "margin-top:6px" });
    pbar.appendChild(
      el("div", {
        class: "vd-level-fill",
        style: `width:${Math.round(state.modelProgress * 100)}%`,
      }),
    );
    card.appendChild(pbar);
  }

  // Language + auto-insert.
  const langRow = el("div", { class: "vd-slot-row" });
  langRow.appendChild(el("label", {}, "language"));
  const langSel = el("select", {
    class: "vd-select",
    onchange: (e: Event) => {
      state.settings = {
        ...state.settings,
        language: (e.target as HTMLSelectElement).value,
      };
      saveSettings(state.settings);
    },
  });
  for (const [code, name] of [
    ["en", "English"],
    ["auto", "Auto-detect"],
    ["es", "Spanish"],
    ["fr", "French"],
    ["de", "German"],
    ["pt", "Portuguese"],
    ["ja", "Japanese"],
    ["zh", "Chinese"],
  ] as const) {
    const opt = el("option", { value: code }, name);
    if (code === state.settings.language) (opt as HTMLOptionElement).selected = true;
    langSel.appendChild(opt);
  }
  langRow.appendChild(langSel);
  card.appendChild(langRow);

  // Auto-insert toggle (mirrors SigmaShake Voice's auto-paste): on = fill the
  // editor; off = put the transcript on the clipboard only.
  const aiRow = el("div", { class: "vd-slot-row" });
  aiRow.appendChild(el("label", {}, "auto-insert"));
  const aiWrap = el("label", { class: "vd-check" });
  aiWrap.appendChild(
    el("input", {
      type: "checkbox",
      checked: state.settings.autoInsert,
      onchange: (e: Event) => {
        state.settings = {
          ...state.settings,
          autoInsert: (e.target as HTMLInputElement).checked,
        };
        saveSettings(state.settings);
      },
    }),
  );
  aiWrap.appendChild(
    el(
      "span",
      { class: "vd-meta-line" },
      "fill the editor automatically (off = copy to clipboard only)",
    ),
  );
  aiRow.appendChild(aiWrap);
  card.appendChild(aiRow);

  if (state.devices.length > 0) {
    const devRow = el("div", { class: "vd-slot-row" });
    devRow.appendChild(el("label", {}, "microphone"));
    const devSel = el("select", {
      class: "vd-select",
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        state.settings = { ...state.settings, deviceId: v || null };
        saveSettings(state.settings);
      },
    });
    devSel.appendChild(el("option", { value: "" }, "System default"));
    for (const d of state.devices) {
      const opt = el(
        "option",
        { value: d.deviceId },
        d.label || `Microphone ${d.deviceId.slice(0, 6)}`,
      );
      if (d.deviceId === state.settings.deviceId) (opt as HTMLOptionElement).selected = true;
      devSel.appendChild(opt);
    }
    devRow.appendChild(devSel);
    card.appendChild(devRow);
  }

  return card;
}

function renderInputCard(): HTMLElement {
  const card = el("section", { class: "vd-card" });
  card.appendChild(el("h2", {}, "Transcript → rule"));

  const textarea = el("textarea", {
    id: "vd-transcript",
    class: "vd-textarea",
    rows: 3,
    placeholder:
      'Dictate with the hotkey, or type a rule: "block any command containing dangerous-cmd" or "ask before editing the migrations folder"',
    value: state.transcript,
    oninput: (event: Event) => {
      state.transcript = (event.target as HTMLTextAreaElement).value;
    },
  });
  card.appendChild(textarea);

  const actions = el("div", { class: "vd-row-actions" });
  actions.appendChild(
    el(
      "button",
      {
        class: "vd-button",
        disabled: !state.transcript.trim(),
        onclick: () => void copyTranscript(),
      },
      "Copy",
    ),
  );
  actions.appendChild(
    el(
      "button",
      {
        class: "vd-button",
        dataset: { variant: "primary" },
        disabled: state.matching || !state.transcript.trim(),
        onclick: () => runMatch(state.transcript),
      },
      state.matching ? "Matching…" : "Match Template",
    ),
  );
  card.appendChild(actions);
  return card;
}

function renderTemplateGallery(): HTMLElement {
  const card = el("section", { class: "vd-card" });
  card.appendChild(el("h2", {}, "Or pick a template"));
  if (state.templates.length === 0) {
    card.appendChild(el("div", { class: "vd-meta-line" }, "Loading templates…"));
    return card;
  }
  const grid = el("div", { class: "vd-template-grid" });
  for (const t of state.templates) {
    grid.appendChild(
      el(
        "button",
        {
          class: "vd-template",
          onclick: () => {
            state.transcript = t.example;
            runMatch(t.example);
          },
        },
        el("span", { class: "vd-template-name" }, t.name),
        el("span", { class: "vd-template-desc" }, t.description),
        el("span", { class: "vd-template-example" }, `"${t.example}"`),
      ),
    );
  }
  card.appendChild(grid);
  return card;
}

function renderNoMatch(): HTMLElement {
  const card = el("section", { class: "vd-card" });
  card.appendChild(el("h2", {}, "No template matched"));
  card.appendChild(
    el(
      "div",
      { class: "vd-status", dataset: { tone: "warn" } },
      "The deterministic matcher could not recognise the intent. Try one of the templates above, or rephrase using the example wording.",
    ),
  );
  return card;
}

function renderMatchedPanel(): HTMLElement {
  const result = state.result;
  if (!result?.templateId) return el("div");
  const template = state.templates.find((t) => t.id === result.templateId);
  if (!template) return el("div");

  const card = el("section", { class: "vd-card" });
  card.appendChild(el("h2", {}, `Matched: ${template.name}`));
  card.appendChild(el("div", { class: "vd-meta-line" }, template.description));
  card.appendChild(el("div", { class: "vd-divider" }));

  for (const slot of template.slots) {
    const value = state.editedSlots[slot.name] ?? "";
    const missing = (result.missingSlots ?? []).includes(slot.name);
    const row = el("div", {
      class: "vd-slot-row",
      dataset: { missing: String(missing) },
    });
    row.appendChild(el("label", {}, slot.label + (slot.required ? " *" : "")));
    row.appendChild(
      el("input", {
        type: "text",
        value,
        placeholder: slot.placeholder ?? "",
        oninput: (event: Event) => {
          state.editedSlots = {
            ...state.editedSlots,
            [slot.name]: (event.target as HTMLInputElement).value,
          };
        },
      }),
    );
    card.appendChild(row);
  }

  const nameRow = el("div", { class: "vd-slot-row" });
  nameRow.appendChild(el("label", {}, "rule name"));
  nameRow.appendChild(
    el("input", {
      type: "text",
      value: state.editedName,
      placeholder: "kebab-case-id",
      oninput: (event: Event) => {
        state.editedName = (event.target as HTMLInputElement).value;
      },
    }),
  );
  card.appendChild(nameRow);

  const sevRow = el("div", { class: "vd-slot-row" });
  sevRow.appendChild(el("label", {}, "severity"));
  const sevGroup = el("div", { class: "vd-severity-group" });
  for (const s of ["error", "warning", "info"] as const) {
    sevGroup.appendChild(
      el(
        "button",
        {
          class: "vd-severity-button",
          dataset: { active: String(state.editedSeverity === s) },
          onclick: () => {
            state.editedSeverity = s;
            render();
          },
        },
        s,
      ),
    );
  }
  sevRow.appendChild(sevGroup);
  card.appendChild(sevRow);

  const prRow = el("div", { class: "vd-slot-row" });
  prRow.appendChild(el("label", {}, "priority"));
  prRow.appendChild(
    el("input", {
      type: "number",
      value: String(state.editedPriority),
      min: 0,
      max: 100,
      oninput: (event: Event) => {
        const n = Number((event.target as HTMLInputElement).value);
        state.editedPriority = Math.max(0, Math.min(100, isNaN(n) ? 0 : n));
      },
    }),
  );
  card.appendChild(prRow);

  const applyRow = el("div", { class: "vd-row-actions" });
  applyRow.appendChild(
    el(
      "button",
      {
        class: "vd-button",
        disabled: state.matching,
        onclick: () => rebuildFromEdits(),
      },
      state.matching ? "Rebuilding…" : "Apply edits",
    ),
  );
  card.appendChild(applyRow);

  card.appendChild(el("div", { class: "vd-divider" }));
  card.appendChild(el("h2", {}, "Generated .rules preview"));
  if ((result.missingSlots ?? []).length > 0) {
    card.appendChild(
      el(
        "div",
        { class: "vd-status", dataset: { tone: "warn" } },
        "Fill the required slots above to see the rule.",
      ),
    );
  }
  if (result.previewError) {
    card.appendChild(
      el(
        "div",
        { class: "vd-status", dataset: { tone: "err" } },
        `Preview error: ${result.previewError}`,
      ),
    );
  }
  if (result.preview) {
    card.appendChild(el("pre", { class: "vd-preview" }, result.preview));
  }
  if (result.args) {
    card.appendChild(
      el(
        "div",
        { class: "vd-meta-line" },
        `decision=${result.args.decision} · target=${result.args.target} · field=${result.args.field} · op=${result.args.operator}`,
      ),
    );
  }

  const saveRow = el("div", { class: "vd-row-actions" });
  if (state.saveErr) {
    saveRow.appendChild(
      el(
        "span",
        { class: "vd-meta-line", style: "color:var(--red); margin-right:auto;" },
        state.saveErr,
      ),
    );
  } else if (result.args) {
    saveRow.appendChild(
      el(
        "span",
        { class: "vd-meta-line", style: "margin-right:auto;" },
        `will write .sigmashake/rules/${state.editedName || result.args.name}.rules`,
      ),
    );
  }
  saveRow.appendChild(
    el(
      "button",
      {
        class: "vd-button",
        dataset: { variant: "primary" },
        disabled: state.saving || !result.args,
        onclick: () => save(false),
      },
      state.saving ? "Saving…" : "Save Rule",
    ),
  );
  card.appendChild(saveRow);
  return card;
}

function render(): void {
  const main = document.getElementById("vd-main");
  if (!main) return;
  main.replaceChildren();

  if (state.status) {
    main.appendChild(
      el("div", { class: "vd-status", dataset: { tone: state.status.tone } }, state.status.message),
    );
  }

  main.appendChild(renderDictationCard());
  main.appendChild(renderInputCard());

  if (!state.result) {
    main.appendChild(renderTemplateGallery());
  } else if (!state.result.matched) {
    main.appendChild(renderNoMatch());
    main.appendChild(renderTemplateGallery());
  } else {
    main.appendChild(renderMatchedPanel());
  }
  paintLevel();
}

async function enumerateDevices(): Promise<void> {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const all = await navigator.mediaDevices.enumerateDevices();
    state.devices = all.filter((d) => d.kind === "audioinput");
    render();
  } catch {
    /* enumeration not permitted yet — populated after first mic grant */
  }
}

function bootstrap(): void {
  render();
  void loadTemplates();
  void enumerateDevices();
  void isModelCached(modelUrl()).then((cached) => {
    state.modelCached = cached;
    render();
  });
  document.addEventListener("keydown", onDocKeydown);
  void initDesktopHotkey();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
