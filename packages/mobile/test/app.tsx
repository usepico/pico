// A phone for the app to run on, in a DOM, with a keychain, links and a front a test controls, and
// stand-in pico/servers to connect to.
import { createRoot } from "react-dom/client";
import { afterEach, expect, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import {
  App,
  type Keychain,
  type OpenSocket,
  type Platform,
  storedEndpoint,
} from "@usepico/mobile/app";
import { fakeServer } from "./server.ts";

export const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

export const connected = "Connected to pico.";

// A keychain that throws the given problem on each read or write it names.
export const keychain = (
  fails: { readonly read?: string; readonly write?: string } = {},
): Keychain => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => {
      if (fails.read !== undefined) throw new Error(fails.read);
      return items.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (fails.write !== undefined) throw new Error(fails.write);
      items.set(key, value);
    },
  };
};

export const stored = (store: Keychain) => Result.getOrUndefined(storedEndpoint(store));

// A phone whose app opens with the given link, or none, and later receives the links a test sends.
export const phone = (
  store: Keychain,
  initial: string | null | Promise<string | null> = null,
  openSocket: OpenSocket = (url) => new WebSocket(url),
) => {
  const listeners = new Set<(url: string) => void>();
  const watchers = new Set<(active: boolean) => void>();
  let active = true;
  const platform: Platform = {
    keychain: store,
    initialUrl: () => Promise.resolve(initial),
    onUrl: (hear) => {
      listeners.add(hear);
      return () => listeners.delete(hear);
    },
    openSocket,
    foreground: {
      active: () => active,
      onChange: (hear) => {
        watchers.add(hear);
        return () => watchers.delete(hear);
      },
    },
  };
  return {
    platform,
    open: (url: string) => listeners.forEach((hear) => hear(url)),
    // Sends the app to the background, or brings it to the front.
    front: (next: boolean) => {
      active = next;
      watchers.forEach((hear) => hear(next));
    },
    listening: () => listeners.size > 0,
  };
};

export const launched = (platform: Platform) => {
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  view.render(<App platform={platform} insets={insets} />);
  const quit = () => view.unmount();
  unmounts.push(quit);
  return { container, text: () => container.textContent ?? "", quit };
};

// A stand-in pico/server on a free port, or the given one, and the link that names it.
export const served = async (port = 0) => {
  const scope = Scope.makeUnsafe();
  const server = await Effect.runPromise(fakeServer(port).pipe(Scope.provide(scope)));
  const { endpoint } = server;
  return {
    endpoint,
    initialized: server.initialized,
    link: `pico-next://connect?port=${endpoint.port}&token=${endpoint.token}`,
    // Waits until the app says it is connected, after the given notes.
    connectedIn: (app: { readonly text: () => string }, before = "") =>
      vi.waitFor(() => expect(app.text()).toBe(before + connected), { timeout: 5000 }),
    stop: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
};
