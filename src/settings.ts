// Persisted Voice Dictation settings (hotkey, language, mic, model source).
//
// Stored in localStorage so the choice survives daemon restarts and follows the
// browser profile. `mergeSettings` is pure and unit-tested; the load/save
// wrappers degrade to defaults when storage is unavailable (private mode, etc).

import { DEFAULT_HOTKEY, normalizeCombo } from "./hotkey";

export interface VoiceSettings {
  /** Canonical hotkey combo that toggles dictation. */
  hotkey: string;
  /** Whisper language code ('en', 'es', …) or 'auto' for detection. */
  language: string;
  /** When true, transcripts auto-fill the active dictation field. */
  autoInsert: boolean;
  /** Preferred input device id, or null for the system default. */
  deviceId: string | null;
  /** Optional override for the Whisper model URL (else the built-in default). */
  modelUrl: string | null;
}

export const DEFAULT_SETTINGS: VoiceSettings = {
  hotkey: DEFAULT_HOTKEY,
  language: "en",
  autoInsert: true,
  deviceId: null,
  modelUrl: null,
};

const STORAGE_KEY = "voice-dictation.settings.v1";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Coerce an untrusted parsed object into a complete, valid settings record. */
export function mergeSettings(parsed: Partial<VoiceSettings>): VoiceSettings {
  return {
    hotkey:
      typeof parsed.hotkey === "string" && parsed.hotkey.trim()
        ? normalizeCombo(parsed.hotkey)
        : DEFAULT_SETTINGS.hotkey,
    language:
      typeof parsed.language === "string" && parsed.language.trim()
        ? parsed.language
        : DEFAULT_SETTINGS.language,
    autoInsert:
      typeof parsed.autoInsert === "boolean" ? parsed.autoInsert : DEFAULT_SETTINGS.autoInsert,
    deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : null,
    modelUrl:
      typeof parsed.modelUrl === "string" && parsed.modelUrl.trim() ? parsed.modelUrl : null,
  };
}

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSettings(store?: StorageLike): VoiceSettings {
  const s = store ?? safeStorage();
  if (!s) return { ...DEFAULT_SETTINGS };
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return mergeSettings(JSON.parse(raw) as Partial<VoiceSettings>);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(value: VoiceSettings, store?: StorageLike): void {
  const s = store ?? safeStorage();
  if (!s) return;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* quota exceeded or storage disabled — settings stay in memory only */
  }
}
