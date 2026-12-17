// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { Bridge } from "@usepico/desktop/main";
import { fakeServer } from "../../test/server.ts";
import { App } from "@usepico/desktop/page";

const root = { action: "acme/app/root", input: {} };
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

it("shows why the main process found nothing to connect to", async () => {
  const text = shown({
    connection: () =>
      Promise.resolve({ _tag: "Unreachable", problem: "pico/server is not running" }),
    unopened: () => Promise.reject(new Error("unused")),
  });
  await vi.waitFor(() => expect(text()).toBe("pico/server is not running"));
});

it("renders the root pico/server names, and keeps it under a banner once the connection is lost", async () => {
  const scope = Effect.runSync(Scope.make());
  const server = await Effect.runPromise(fakeServer([root]).pipe(Scope.provide(scope)));
  const text = shown({
    connection: () => Promise.resolve({ _tag: "Endpoint", endpoint: server.endpoint }),
    unopened: () => Promise.reject(new Error("unused")),
  });
  await vi.waitFor(
    async () => {
      await Effect.runPromise(
        server.send(root.action, {
          _tag: "Snapshot",
          rows: [{ key: "a", order: "0", node: "hello" }],
        }),
      );
      expect(text()).toBe("hello");
    },
    { timeout: 5000 },
  );
  await Effect.runPromise(Scope.close(scope, Exit.void));
  await vi.waitFor(() =>
    expect(text()).toBe("lost the connection to pico/server: its websocket closedhello"),
  );
});
