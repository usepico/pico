// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { Bridge } from "@usepico/desktop/main";
import { App } from "@usepico/desktop/page";
import { fakeServer } from "../../test/server.ts";

const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

const shown = (bridge: Bridge) => {
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  view.render(<App bridge={bridge} />);
  unmounts.push(() => view.unmount());
  return () => container.textContent ?? "";
};

// A fake pico/server that a test stops and starts again, on the same port unless it names one.
const serving = async () => {
  const start = (port: number) => {
    const scope = Effect.runSync(Scope.make());
    return Effect.runPromise(fakeServer(port).pipe(Scope.provide(scope))).then((server) => ({
      server,
      stop: () => Effect.runPromise(Scope.close(scope, Exit.void)),
    }));
  };
  let current = await start(0);
  return {
    get server() {
      return current.server;
    },
    stop: () => current.stop(),
    start: async (port = current.server.endpoint.port) => {
      current = await start(port);
    },
  };
};

// A bridge whose main process answers the endpoint the fake server has now.
const bridgeTo = (daemon: { readonly server: { readonly endpoint: unknown } }): Bridge => ({
  connection: () => Promise.resolve({ _tag: "Endpoint", endpoint: daemon.server.endpoint }),
  unopened: () => Promise.resolve({ _tag: "NothingListens", port: 1 }),
});

const connected = "Connected to pico.";

it("says why the main process found nothing to connect to while it attempts again, and that it is connected once pico/server starts", async () => {
  const daemon = await serving();
  let running = false;
  const text = shown({
    ...bridgeTo(daemon),
    connection: () =>
      Promise.resolve(
        running
          ? { _tag: "Endpoint", endpoint: daemon.server.endpoint }
          : { _tag: "Unreachable", problem: "pico/server is not running" },
      ),
  });
  await vi.waitFor(() =>
    expect(text()).toBe("pico/server is not running. Attempting to connect..."),
  );
  running = true;
  await vi.waitFor(() => expect(text()).toBe(connected), { timeout: 5000 });
  await daemon.stop();
});

it("says it lost the connection and attempts to reconnect while pico/server is gone, and that it is connected once pico/server is back on its port", async () => {
  const daemon = await serving();
  const text = shown(bridgeTo(daemon));
  await vi.waitFor(() => expect(text()).toBe(connected));
  await daemon.stop();
  await vi.waitFor(() =>
    expect(text()).toBe(
      "lost the connection to pico/server: its websocket closed. Attempting to reconnect...",
    ),
  );
  await daemon.start();
  await vi.waitFor(() => expect(text()).toBe(connected), { timeout: 5000 });
  await daemon.stop();
});

it("reconnects to the port server.json names now when pico/server comes back on another port", async () => {
  const daemon = await serving();
  const text = shown(bridgeTo(daemon));
  await vi.waitFor(() => expect(text()).toBe(connected));
  await daemon.stop();
  await vi.waitFor(() => expect(text()).toContain("Attempting to reconnect..."));
  await daemon.start(0);
  await vi.waitFor(() => expect(text()).toBe(connected), { timeout: 5000 });
  await daemon.stop();
});
