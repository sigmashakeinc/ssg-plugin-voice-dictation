// Hotkey capture + matching for the Voice Dictation plugin.
//
// A "combo" is a canonical, layout-independent string built from the physical
// key (KeyboardEvent.code) plus modifier flags, e.g. 'PageDown', 'F9',
// 'Ctrl+Shift+KeyD'. We key off `event.code` (not `event.key`) so the binding
// is stable across keyboard layouts — the same physical key always matches.
//
// Pure functions only — no DOM, no globals — so they unit-test directly.

/** Default activation key. Mirrors SigmaShake Voice (sigmashake-voice) which
 *  defaults to PageDown — a single, modifier-free key that works on Wayland. */
export const DEFAULT_HOTKEY = "PageDown";

/** Modifier order is fixed so a combo has exactly one canonical spelling. */
const MOD_ORDER = ["Ctrl", "Alt", "Shift", "Meta"] as const;

interface KeyLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** True when `code` names a bare modifier key (Shift/Ctrl/Alt/Meta). */
function isModifierCode(code: string): boolean {
  return (
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "MetaLeft" ||
    code === "MetaRight" ||
    code === "OSLeft" ||
    code === "OSRight"
  );
}

function modifierList(e: KeyLike): string[] {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Meta");
  return mods;
}

/**
 * Build a canonical combo from a keyboard event. Returns null while only a
 * modifier is held (so the capture UI waits for a "real" key).
 */
export function comboFromEvent(e: KeyLike): string | null {
  if (!e.code || isModifierCode(e.code)) return null;
  const parts = [...modifierList(e), e.code];
  return parts.join("+");
}

/** Re-spell an arbitrary user/string combo into the canonical ordering. */
export function normalizeCombo(raw: string): string {
  const tokens = raw
    .split("+")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return "";
  const key = tokens[tokens.length - 1] ?? "";
  const present = new Set(
    tokens.slice(0, -1).map((t) => {
      const low = t.toLowerCase();
      if (low === "control" || low === "ctrl") return "Ctrl";
      if (low === "alt" || low === "option") return "Alt";
      if (low === "shift") return "Shift";
      if (low === "meta" || low === "cmd" || low === "command" || low === "super") return "Meta";
      return t;
    }),
  );
  const mods = MOD_ORDER.filter((m) => present.has(m));
  return [...mods, key].join("+");
}

/** True when a keydown event matches a stored combo. */
export function eventMatchesCombo(e: KeyLike, combo: string): boolean {
  if (!combo) return false;
  const got = comboFromEvent(e);
  if (got === null) return false;
  return got === normalizeCombo(combo);
}

const CODE_LABELS: Record<string, string> = {
  Space: "Space",
  PageUp: "PgUp",
  PageDown: "PgDn",
  ScrollLock: "ScrLk",
  Pause: "Pause",
  Insert: "Ins",
  Delete: "Del",
  Home: "Home",
  End: "End",
  Enter: "Enter",
  Escape: "Esc",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
};

/** Map a physical key code to a short, human-readable label. */
function labelForCode(code: string): string {
  if (CODE_LABELS[code]) return CODE_LABELS[code] as string;
  if (code.startsWith("Key")) return code.slice(3); // KeyD -> D
  if (code.startsWith("Digit")) return code.slice(5); // Digit1 -> 1
  if (code.startsWith("Numpad")) return `Num${code.slice(6)}`;
  if (/^F\d{1,2}$/.test(code)) return code; // F1..F20
  if (code.startsWith("Arrow")) return code.slice(5); // ArrowUp -> Up
  return code;
}

/** Pretty-print a combo for the settings UI, e.g. 'Ctrl+Shift+D'. */
export function formatComboForDisplay(combo: string): string {
  if (!combo) return "Unset";
  const norm = normalizeCombo(combo);
  const tokens = norm.split("+");
  const key = tokens[tokens.length - 1] ?? "";
  const mods = tokens.slice(0, -1);
  return [...mods, labelForCode(key)].join("+");
}

/**
 * Translate a combo into an Electrobun/Electron accelerator string for OS-level
 * global-hotkey registration in SigmaShake Desktop. Returns null when the key
 * cannot be expressed as an accelerator.
 */
export function toElectrobunAccelerator(combo: string): string | null {
  const norm = normalizeCombo(combo);
  if (!norm) return null;
  const tokens = norm.split("+");
  const key = tokens[tokens.length - 1] ?? "";
  const mods = tokens.slice(0, -1).map((m) => {
    if (m === "Ctrl" || m === "Meta") return "CommandOrControl";
    return m; // Alt, Shift
  });
  const accelKey = labelForCode(key);
  // Electron accelerators use these names for the common non-printing keys.
  const ACCEL: Record<string, string> = {
    PgUp: "PageUp",
    PgDn: "PageDown",
    ScrLk: "ScrollLock",
    Ins: "Insert",
    Del: "Delete",
    Esc: "Escape",
    Up: "Up",
    Down: "Down",
    Left: "Left",
    Right: "Right",
  };
  const finalKey = ACCEL[accelKey] ?? accelKey;
  if (!finalKey) return null;
  // Dedupe (CommandOrControl could appear twice if both Ctrl+Meta were held).
  const uniqueMods = [...new Set(mods)];
  return [...uniqueMods, finalKey].join("+");
}
