// @vitest-environment happy-dom
// Keeping the screen on while shopping, and the Account sheet setting that turns it off.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSignedIn } from "./app.test-support.tsx";

/** A stand-in for navigator.wakeLock that records each request and its release. */
function fakeWakeLock(request: () => Promise<WakeLockSentinel> = grant) {
  const spy = vi.fn<(type: "screen") => Promise<WakeLockSentinel>>(request);
  Object.defineProperty(navigator, "wakeLock", { value: { request: spy }, configurable: true });
  return spy;
}

const released: boolean[] = [];
function grant(): Promise<WakeLockSentinel> {
  const index = released.push(false) - 1;
  // Only the parts the app uses; the rest of the sentinel is EventTarget plumbing.
  const sentinel: Pick<WakeLockSentinel, "released" | "release"> = {
    get released() {
      return released[index] ?? true;
    },
    release: () => {
      released[index] = true;
      return Promise.resolve();
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a partial fake is enough here
  return Promise.resolve(sentinel as WakeLockSentinel);
}

beforeEach(() => {
  released.length = 0;
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "wakeLock");
});

async function startShopping() {
  const app = await openSignedIn();
  await app.user.click(screen.getByRole("button", { name: "Start shopping" }));
  await screen.findByRole("heading", { name: "0 of 4 in cart" });
  return app;
}

describe("keeping the screen awake", () => {
  it("holds a wake lock while shopping and lets go when leaving", async () => {
    const request = fakeWakeLock();
    const { user } = await startShopping();
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
    expect(released).toEqual([false]);

    await user.click(screen.getByRole("button", { name: "List" }));
    await waitFor(() => expect(released).toEqual([true]));
  });

  it("asks again when the app comes back to the foreground", async () => {
    const request = fakeWakeLock();
    await startShopping();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));

    released[0] = true; // what the browser does when the page is hidden
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });

  it("keeps shopping working when the lock is refused", async () => {
    const request = fakeWakeLock(() => Promise.reject(new DOMException("no", "NotAllowedError")));
    const { user } = await startShopping();
    await waitFor(() => expect(request).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: /^Milk/ }));
    expect(await screen.findByRole("heading", { name: "1 of 4 in cart" })).toBeDefined();
  });

  it("keeps shopping working where there's no wake lock at all", async () => {
    const { user } = await startShopping();
    await user.click(screen.getByRole("button", { name: /^Milk/ }));
    expect(await screen.findByRole("heading", { name: "1 of 4 in cart" })).toBeDefined();
  });

  it("is on by default and can be turned off in the Account sheet", async () => {
    const request = fakeWakeLock();
    const { user } = await openSignedIn();
    await user.click(screen.getByRole("button", { name: "Account" }));
    const box = within(screen.getByRole("dialog", { name: "Account" })).getByRole("checkbox", {
      name: "Keep screen awake while shopping",
    });
    expect(box).toHaveProperty("checked", true);

    await user.click(box);
    expect(box).toHaveProperty("checked", false);
    expect(window.localStorage.getItem("quickshop.keepAwake")).toBe("off");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Start shopping" }));
    await screen.findByRole("heading", { name: "0 of 4 in cart" });
    expect(request).not.toHaveBeenCalled();
  });
});
