// SigmaShake Desktop (Electrobun) bridge — optional native global hotkey.
//
// In a plain browser (the SSG dashboard at 127.0.0.1) the plugin registers an
// in-page hotkey on `document`. Inside SigmaShake Desktop the Electrobun main
// process can register a TRUE OS-global hotkey (works even when the dashboard
// isn't focused) and notify the webview. The desktop shell injects the bridge
// below as `window.__SIGMASHAKE_DESKTOP__`; we feature-detect it and fall back
// gracefully when it's absent. No hard dependency on Electrobun.

export interface DesktopHotkeyBridge {
  /** Register an OS-global hotkey (Electron-style accelerator). Resolves true
   *  on success; false if the OS/compositor refused the binding. */
  registerGlobalHotkey(accelerator: string): Promise<boolean>;
  /** Remove any global hotkey this plugin registered. */
  unregisterGlobalHotkey(): Promise<void>;
  /** Subscribe to global-hotkey presses pushed from the Bun main process. */
  onGlobalHotkey(handler: () => void): void;
}

export interface SigmashakeDesktop {
  /** Desktop app version, when exposed. */
  version?: string;
  /** Global-hotkey bridge, present only in builds that wired it. */
  hotkey?: DesktopHotkeyBridge;
}

declare global {
  interface Window {
    __SIGMASHAKE_DESKTOP__?: SigmashakeDesktop;
  }
}

/** True when running inside SigmaShake Desktop. */
export function isDesktop(): boolean {
  return typeof window !== "undefined" && window.__SIGMASHAKE_DESKTOP__ !== undefined;
}

/** The native global-hotkey bridge, or null in a plain browser. */
export function detectDesktopHotkeyBridge(): DesktopHotkeyBridge | null {
  if (typeof window === "undefined") return null;
  return window.__SIGMASHAKE_DESKTOP__?.hotkey ?? null;
}
