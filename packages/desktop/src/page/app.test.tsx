// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { Bridge } from "@usepico/desktop/main";
import { fakeServer } from "../../test/server.ts";
import { App } from "@usepico/desktop/page";
import { memorySql } from "../../test/sql.ts";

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
  const quit = () => view.unmount();
  unmounts.push(quit);
  return {
    text: () => container.textContent ?? "",
    press: (label: string) =>
      container.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click(),
    quit,
  };
};

it("shows why the main process found nothing to connect to", async () => {
  const { text } = shown({
    connection: () =>
      Promise.resolve({ _tag: "Unreachable", problem: "pico/server is not running" }),
    unopened: () => Promise.reject(new Error("unused")),
    sql: memorySql(),
  });
  await vi.waitFor(() => expect(text()).toBe("pico/server is not running"));
});

it("renders the root pico/server names, and keeps it under a banner once the connection is lost", async () => {
  const scope = Effect.runSync(Scope.make());
  const server = await Effect.runPromise(fakeServer([root]).pipe(Scope.provide(scope)));
  const { text } = shown({
    connection: () => Promise.resolve({ _tag: "Endpoint", endpoint: server.endpoint }),
    unopened: () => Promise.reject(new Error("unused")),
    sql: memorySql(),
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

// A counter that starts at the value it saved on this device, and saves one more on each press.
const counter = `module.exports.Counter = function (props, host) {
  let count = host.saved ?? 0;
  const draw = () => host.render({ t: "Pressable", p: { onPress: { event: "add" }, label: "add" }, c: ["count: " + count] });
  draw();
  return {
    update: () => {},
    result: () => {},
    dispatch: () => { count++; host.save(count); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("keeps what a Device saves in the database the bridge reaches, where the next launch reads it", async () => {
  const sha = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(counter))),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const node = {
    t: "Device",
    p: {
      module: { sha256: sha, fetch: { action: "acme/keep/device", input: { sha256: sha } } },
      export: "Counter",
      props: {},
    },
  };
  const scope = Effect.runSync(Scope.make());
  const server = await Effect.runPromise(
    fakeServer([root], { "acme/keep/device": counter }).pipe(Scope.provide(scope)),
  );
  const sql = memorySql();
  const bridge: Bridge = {
    connection: () => Promise.resolve({ _tag: "Endpoint", endpoint: server.endpoint }),
    unopened: () => Promise.reject(new Error("unused")),
    sql,
  };
  const shownUntil = (text: () => string, expected: string) =>
    vi.waitFor(
      async () => {
        await Effect.runPromise(
          server.send(root.action, { _tag: "Snapshot", rows: [{ key: "a", order: "0", node }] }),
        );
        expect(text()).toBe(expected);
      },
      { timeout: 5000 },
    );
  const first = shown(bridge);
  await shownUntil(first.text, "count: 0");
  first.press("add");
  await vi.waitFor(() => expect(first.text()).toBe("count: 1"));
  first.press("add");
  await vi.waitFor(async () =>
    expect(await sql("SELECT plugin, export, value FROM device_state", [], "rows")).toStrictEqual([
      { plugin: "acme/keep", export: "Counter", value: "2" },
    ]),
  );
  first.quit();
  const second = shown(bridge);
  await shownUntil(second.text, "count: 2");
  await Effect.runPromise(Scope.close(scope, Exit.void));
});
