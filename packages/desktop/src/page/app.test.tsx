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

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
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
    container,
    text: () => container.textContent ?? "",
    press: (label: string) =>
      container.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click(),
    quit,
  };
};

// A fake pico/server that a test stops and starts again, on the same port unless it names one.
const serving = async (roots = [root], answers: Readonly<Record<string, string>> = {}) => {
  const start = (port: number) => {
    const scope = Effect.runSync(Scope.make());
    return Effect.runPromise(fakeServer(roots, answers, port).pipe(Scope.provide(scope))).then(
      (server) => ({ server, stop: () => Effect.runPromise(Scope.close(scope, Exit.void)) }),
    );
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
  sql: memorySql(),
});

// Sends the view's rows until the window shows the text, since the window subscribes when it
// connects.
const sentUntil = (
  daemon: { readonly server: { readonly send: (action: string, value: never) => unknown } },
  text: () => string,
  expected: string,
  rows: unknown,
  action = root.action,
) =>
  vi.waitFor(
    async () => {
      await Effect.runPromise(
        (daemon.server.send as (action: string, value: unknown) => Effect.Effect<boolean>)(
          action,
          rows,
        ),
      );
      expect(text()).toBe(expected);
    },
    { timeout: 5000 },
  );

const rowsOf = (...nodes: ReadonlyArray<unknown>) => ({
  _tag: "Snapshot",
  rows: nodes.map((node, at) => ({ key: `row${at}`, order: String(at), node })),
});

it("says why the main process found nothing to connect to while it attempts again, and shows the root once pico/server starts", async () => {
  const daemon = await serving();
  let running = false;
  const { text } = shown({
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
  await sentUntil(daemon, text, "hello", rowsOf("hello"));
  await daemon.stop();
});

it("keeps what it showed under a banner while pico/server is gone, and shows the new stream in its place with no blank frame once pico/server is back on its port", async () => {
  const daemon = await serving();
  const { text, container } = shown(bridgeTo(daemon));
  await sentUntil(daemon, text, "hello", rowsOf("hello"));
  const seen: Array<string> = [];
  const observer = new MutationObserver(() => seen.push(container.textContent ?? ""));
  observer.observe(container, { childList: true, subtree: true, characterData: true });
  await daemon.stop();
  // Later attempts replace the first banner with why each failed.
  await vi.waitFor(() =>
    expect(seen).toContain(
      "lost the connection to pico/server: its websocket closed. Attempting to reconnect...hello",
    ),
  );
  await daemon.start();
  await vi.waitFor(() => expect(text()).toBe("hello"), { timeout: 5000 });
  // The new stream starts from no rows, so a row it puts replaces what the last stream showed.
  await sentUntil(daemon, text, "again", {
    _tag: "Put",
    row: { key: "new", order: "0", node: "again" },
  });
  observer.disconnect();
  expect(seen.filter((each) => !each.endsWith("hello") && each !== "again")).toStrictEqual([]);
  expect(daemon.server.subscriptions).toStrictEqual([root.action]);
  await daemon.stop();
});

it("reconnects to the port server.json names now when pico/server comes back on another port", async () => {
  const daemon = await serving();
  const { text } = shown(bridgeTo(daemon));
  await sentUntil(daemon, text, "hello", rowsOf("hello"));
  await daemon.stop();
  await daemon.start(0);
  await sentUntil(daemon, text, "moved", rowsOf("moved"));
  await daemon.stop();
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
  const sha = await sha256(counter);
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

// Two tabs whose press only changes the view the device subscribes to, as pico/layout's Tabs does.
const tabs = `module.exports.Tabs = function (props, host) {
  let chosen = 0;
  const draw = () => host.render({ t: "View", c: [
    ...props.views.map((view, at) => ({ t: "Pressable", p: { onPress: { event: "tab" + at }, label: view.title }, c: [view.title] })),
    { t: "Subscribe", p: props.views[chosen].call },
  ] });
  draw();
  return {
    update: () => {},
    result: () => {},
    dispatch: (event) => { chosen = Number(event.slice(3)); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("keeps the tab it shows across a reconnect, subscribes to that tab's view again, and calls the server that came back", async () => {
  const fetch = { action: "acme/app/device", input: {} };
  const alpha = { action: "acme/alpha/view", input: {} };
  const beta = { action: "acme/beta/view", input: {} };
  const ping = { action: "acme/app/ping", input: {} };
  const node = {
    t: "Device",
    p: {
      module: { sha256: await sha256(tabs), fetch },
      export: "Tabs",
      props: {
        views: [
          { title: "Alpha", call: alpha },
          { title: "Beta", call: beta },
        ],
      },
    },
  };
  const daemon = await serving([root], { [fetch.action]: tabs });
  const { text, press } = shown(bridgeTo(daemon));
  await sentUntil(daemon, text, "AlphaBeta", rowsOf(node));
  press("Beta");
  const pressable = { t: "Pressable", p: { onPress: { call: ping }, label: "Ping" }, c: ["Ping"] };
  await sentUntil(daemon, text, "AlphaBetaPing", rowsOf(pressable), beta.action);
  await daemon.stop();
  await vi.waitFor(() => expect(text()).toMatch(/Attempting to reconnect\.\.\.AlphaBetaPing$/u));
  await daemon.start();
  await vi.waitFor(() => expect(text()).toBe("AlphaBetaPing"), { timeout: 5000 });
  await vi.waitFor(() =>
    expect(daemon.server.subscriptions).toStrictEqual([root.action, beta.action]),
  );
  press("Ping");
  await vi.waitFor(() => expect(daemon.server.calls).toStrictEqual([ping]));
  await daemon.stop();
});

it("shows what it showed on the last launch under a banner while pico/server is not running, a view it showed before when its tab is pressed, and the live views once pico/server starts", async () => {
  const fetch = { action: "acme/app/device", input: {} };
  const alpha = { action: "acme/alpha/view", input: {} };
  const beta = { action: "acme/beta/view", input: {} };
  const ping = { action: "acme/app/ping", input: {} };
  const node = {
    t: "Device",
    p: {
      module: { sha256: await sha256(tabs), fetch },
      export: "Tabs",
      props: {
        views: [
          { title: "Alpha", call: alpha },
          { title: "Beta", call: beta },
        ],
      },
    },
  };
  const daemon = await serving([root], { [fetch.action]: tabs });
  const bridge = bridgeTo(daemon);
  const first = shown(bridge);
  await sentUntil(daemon, first.text, "AlphaBeta", rowsOf(node));
  first.press("Beta");
  const pressable = { t: "Pressable", p: { onPress: { call: ping }, label: "Ping" }, c: ["Ping"] };
  await sentUntil(daemon, first.text, "AlphaBetaPing", rowsOf(pressable), beta.action);
  await vi.waitFor(async () =>
    expect(
      await bridge.sql("SELECT DISTINCT call FROM view_rows ORDER BY call", [], "values"),
    ).toStrictEqual([[JSON.stringify(root)], [JSON.stringify(beta)]]),
  );
  first.quit();
  await daemon.stop();
  let running = false;
  // The window reads the roots it kept only after its first attempt failed.
  let attempts = 0;
  let failed = () => {};
  const firstFailed = new Promise<void>((resolve) => {
    failed = resolve;
  });
  const second = shown({
    ...bridge,
    connection: () => {
      attempts += 1;
      if (attempts === 2) failed();
      return Promise.resolve(
        running
          ? { _tag: "Endpoint", endpoint: daemon.server.endpoint }
          : { _tag: "Unreachable", problem: "pico/server is not running" },
      );
    },
    sql: async (sql, params, mode) => {
      if (sql.startsWith("SELECT calls FROM roots")) await firstFailed;
      return bridge.sql(sql, params, mode);
    },
  });
  // Whether each text the window showed was a notice in place of the window.
  const notices: Array<boolean> = [];
  const observer = new MutationObserver(() =>
    notices.push(
      second.text() !== "" && second.container.querySelector('[role="status"]') === null,
    ),
  );
  observer.observe(second.container, { childList: true, subtree: true, characterData: true });
  await vi.waitFor(() =>
    expect(second.text()).toBe("pico/server is not running. Attempting to connect...AlphaBeta"),
  );
  observer.disconnect();
  expect(notices).not.toContain(true);
  second.press("Beta");
  await vi.waitFor(() =>
    expect(second.text()).toBe("pico/server is not running. Attempting to connect...AlphaBetaPing"),
  );
  await daemon.start();
  running = true;
  await sentUntil(
    daemon,
    second.text,
    "AlphaBetaPing live",
    rowsOf({ ...pressable, c: ["Ping live"] }),
    beta.action,
  );
  second.press("Ping");
  await vi.waitFor(() => expect(daemon.server.calls).toStrictEqual([ping]));
  await daemon.stop();
});

// A tab that shows the last drag event its onDrag heard.
const dragged = `module.exports.Drag = function (props, host) {
  const draw = (heard) => host.render({ t: "View", p: { onDrag: { event: "drag" } }, c: [
    { t: "Pressable", p: { onPress: { event: "press" }, label: "a1", drag: { id: "tab:a1", kind: "tab" } }, c: [heard] },
  ] });
  draw("none");
  return {
    update: () => {},
    result: () => {},
    dispatch: (event, value) => draw(event === "drag" ? value.type + " " + value.drag : event),
    resize: () => {},
    dispose: () => {},
  };
};`;

it("lets Device code hear a drag in the window", async () => {
  const sha = await sha256(dragged);
  const node = {
    t: "Device",
    p: {
      module: { sha256: sha, fetch: { action: "acme/drag/device", input: { sha256: sha } } },
      export: "Drag",
      props: {},
    },
  };
  const daemon = await serving([root], { "acme/drag/device": dragged });
  const window = shown(bridgeTo(daemon));
  await sentUntil(daemon, window.text, "none", rowsOf(node));
  const tab = window.container.querySelector<HTMLElement>('[aria-label="a1"]');
  const pointer = (type: string, x: number, target: EventTarget) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, clientX: x, clientY: 5, isPrimary: true, button: 0 }),
    );
  if (tab === null) throw new Error("no tab");
  pointer("pointerdown", 5, tab);
  pointer("pointermove", 20, document);
  await vi.waitFor(() => expect(window.text()).toBe("start tab:a1"));
  pointer("pointerup", 20, document);
  await vi.waitFor(() => expect(window.text()).toBe("cancel tab:a1"));
  await daemon.stop();
});
