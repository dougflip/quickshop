import { useEffect, useSyncExternalStore } from "react";

// Whether to keep the screen on while shopping. A setting for this phone, not the household, so it
// lives in localStorage rather than syncing. On unless turned off.
const key = "quickshop.keepAwake";
const listeners = new Set<() => void>();

function readKeepAwake(): boolean {
  try {
    return window.localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
}

export function setKeepAwake(on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? "on" : "off");
  } catch {
    // Storage can be unavailable (private browsing); the choice just won't stick.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useKeepAwake(): boolean {
  return useSyncExternalStore(subscribe, readKeepAwake);
}

/**
 * Holds a screen wake lock while mounted and enabled. The browser drops the lock whenever the page
 * is hidden, so it's requested again when the page comes back. Every failure (no API, denied, low
 * battery) is ignored: the screen just sleeps as usual.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let pending = false;
    let sentinel: WakeLockSentinel | null = null;

    const acquire = async () => {
      if (pending || document.visibilityState !== "visible") return;
      if (sentinel !== null && !sentinel.released) return;
      pending = true;
      try {
        if (!("wakeLock" in navigator)) return;
        const lock = await navigator.wakeLock.request("screen");
        if (active) sentinel = lock;
        else await lock.release();
      } catch {
        // Not allowed right now; try again next time the page is shown.
      } finally {
        pending = false;
      }
    };

    const request = () => void acquire();
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", request);
      sentinel?.release().catch(() => {});
    };
  }, [enabled]);
}
