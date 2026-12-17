// @vitest-environment happy-dom
import { Appearance, Text } from "react-native";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { NotRunning } from "@usepico/server/protocol";
import { type Answers, fakeServer } from "../test/server.ts";
import { failing, refused } from "../test/sockets.ts";
import { memorySql } from "../test/sqlite.ts";
import {
  App,
  type Keychain,
  notConnected,
  type OpenSocket,
  type Platform,
  type SvgElement,
  storedEndpoint,
  storeEndpoint,
} from "@usepico/mobile/app";

const root = { action: "acme/app/root", input: {} };
const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

// A keychain that throws the given problem on each read or write it names.
const keychain = (fails: { readonly read?: string; readonly write?: string } = {}): Keychain => {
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

const stored = (store: Keychain) => Result.getOrUndefined(storedEndpoint(store));

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

// Reads markup as react-native-svg's parser does: elements with their attributes camelCased.
const parseSvg = (xml: string): SvgElement => {
  const read = new DOMParser().parseFromString(xml, "image/svg+xml");
  const broken = read.querySelector("parsererror");
  if (broken !== null) throw new Error(broken.textContent ?? "parsererror");
  const element = (node: Element): SvgElement => ({
    tag: node.tagName,
    props: Object.fromEntries(
      [...node.attributes].map((attribute) => [
        attribute.name.replace(/[:-]([a-z])/gu, (_, letter: string) => letter.toUpperCase()),
        attribute.value,
      ]),
    ),
    children: [...node.childNodes].map((child) =>
      child instanceof Element ? element(child) : (child.textContent ?? ""),
    ),
  });
  return element(read.documentElement);
};

// A phone whose app opens with the given link, or none, and later receives the links a test sends.
const phone = (
  store: Keychain,
  initial: string | null | Promise<string | null> = null,
  openSocket: OpenSocket = (url) => new WebSocket(url),
) => {
  const listeners = new Set<(url: string) => void>();
  const platform: Platform = {
    keychain: store,
    initialUrl: () => Promise.resolve(initial),
    onUrl: (hear) => {
      listeners.add(hear);
      return () => listeners.delete(hear);
    },
    sha256,
    openSocket,
    sql: memorySql(),
    svg: {
      parse: (xml, inspect) => inspect(parseSvg(xml)),
      Draw: ({ width, height }) => <Text>{`the phone's svg ${width}x${height}`}</Text>,
    },
  };
  return {
    platform,
    open: (url: string) => listeners.forEach((hear) => hear(url)),
    listening: () => listeners.size > 0,
  };
};

const launched = (platform: Platform) => {
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  view.render(<App platform={platform} insets={insets} />);
  const quit = () => view.unmount();
  unmounts.push(quit);
  return {
    container,
    text: () => container.textContent ?? "",
    press: (label: string) => {
      const button = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
        (each) => each.getAttribute("aria-label") === label || each.textContent === label,
      );
      if (button === undefined) throw new Error(`no button is labelled ${label}`);
      button.click();
    },
    quit,
  };
};

const snapshot = (...nodes: ReadonlyArray<Schema.Json>) => ({
  _tag: "Snapshot",
  rows: nodes.map((node, index) => ({ key: `row${index}`, order: String(index), node })),
});

const served = async (row: Schema.Json, answers: Answers = {}) => {
  const scope = Scope.makeUnsafe();
  const server = await Effect.runPromise(fakeServer([root], answers).pipe(Scope.provide(scope)));
  const { port, token } = server.endpoint;
  // Sends a view's rows until the app shows the text, since the app subscribes when it connects.
  const sentUntil = (
    app: { readonly text: () => string },
    action: string,
    rows: Schema.Json,
    text: string,
  ) =>
    vi.waitFor(
      async () => {
        await Effect.runPromise(server.send(action, rows));
        expect(app.text()).toBe(text);
      },
      { timeout: 5000 },
    );
  return {
    endpoint: server.endpoint,
    calls: server.calls,
    subscriptions: server.subscriptions,
    link: `pico-next://connect?port=${port}&token=${token}`,
    sentUntil,
    shownIn: (app: { readonly text: () => string }, text: string, before = "") =>
      sentUntil(app, root.action, snapshot(row), before + text),
    stop: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
};

it("says it is not connected and how to connect when it opens with no link and nothing stored", async () => {
  const app = launched(phone(keychain()).platform);
  await vi.waitFor(() => expect(app.text()).toBe(notConnected));
  expect(notConnected).toContain("pico-next://connect?port=<port>&token=<token>");
});

it("connects to the endpoint a link names, stores it, and connects to it again on the next launch without a link", async () => {
  const server = await served("hello");
  const store = keychain();
  const first = launched(phone(store, server.link).platform);
  await server.shownIn(first, "hello");
  expect(stored(store)).toStrictEqual(server.endpoint);
  first.quit();
  const second = launched(phone(store).platform);
  await server.shownIn(second, "hello");
  await server.stop();
});

// A counter that starts at the value it saved on the phone, and saves one more on each press.
const counter = `module.exports.Counter = function (props, host) {
  let count = host.saved ?? 0;
  const draw = () => host.render({ t: "Pressable", p: { onPress: { event: "add" } }, c: ["count: " + count] });
  draw();
  return {
    update: () => {},
    result: () => {},
    dispatch: () => { count++; host.save(count); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("keeps what a Device saves in the phone's database, where the next launch reads it", async () => {
  const sha = await sha256(counter);
  const node = {
    t: "Device",
    p: {
      module: { sha256: sha, fetch: { action: "acme/keep/device", input: { sha256: sha } } },
      export: "Counter",
      props: {},
    },
  };
  const server = await served(node, { answers: { "acme/keep/device": counter } });
  const sql = memorySql();
  const store = keychain();
  const first = launched({ ...phone(store, server.link).platform, sql });
  await server.shownIn(first, "count: 0");
  first.press("count: 0");
  await vi.waitFor(() => expect(first.text()).toBe("count: 1"));
  first.press("count: 1");
  await vi.waitFor(async () =>
    expect(await sql.rows("SELECT plugin, export, value FROM device_state", [])).toStrictEqual([
      { plugin: "acme/keep", export: "Counter", value: "2" },
    ]),
  );
  first.quit();
  const second = launched({ ...phone(store).platform, sql });
  await server.shownIn(second, "count: 2");
  await server.stop();
});

it("connects to a second link's endpoint while it runs, and keeps the stored endpoint when a link is refused, saying why", async () => {
  const one = await served("one");
  const two = await served("two");
  const store = keychain();
  const { platform, open } = phone(store, one.link);
  const app = launched(platform);
  await one.shownIn(app, "one");
  open(two.link);
  await two.shownIn(app, "two");
  expect(stored(store)).toStrictEqual(two.endpoint);
  open("pico-next://connect?port=1&token=short");
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "Refused the link: token: expected the 43 base64url characters of a token" + "two",
    ),
  );
  expect(stored(store)).toStrictEqual(two.endpoint);
  open(one.link);
  await one.shownIn(app, "one");
  await one.stop();
  await two.stop();
});

it("keeps the endpoint of a link heard while it opened when the link it opened with comes later", async () => {
  const one = await served("one");
  const two = await served("two");
  const store = keychain();
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, open, listening } = phone(store, initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  open(two.link);
  await two.shownIn(app, "two");
  resolve(one.link);
  // The app heard the link it opened with before this await returns.
  await initial;
  expect(stored(store)).toStrictEqual(two.endpoint);
  await two.shownIn(app, "two");
  await one.stop();
  await two.stop();
});

it("keeps saying why a link heard while it opened was refused when the link it opened with connects later", async () => {
  const one = await served("one");
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, open, listening } = phone(keychain(), initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  open("pico-next://pair");
  const refusal =
    "Refused the link: it is not a link of the form pico-next://connect?port=<port>&token=<token>";
  await vi.waitFor(() => expect(app.text()).toBe(refusal));
  resolve(one.link);
  await one.shownIn(app, "one", refusal);
  await one.stop();
});

it("stores nothing from the link it opened with when that link comes after it quit", async () => {
  const one = await served("one");
  const store = keychain();
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, listening } = phone(store, initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  app.quit();
  resolve(one.link);
  await initial;
  expect(stored(store)).toBeUndefined();
  await one.stop();
});

it("says why a refused link was refused, then connects to the stored endpoint", async () => {
  const server = await served("hello");
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  const app = launched(phone(store, "pico-next://pair").platform);
  await server.shownIn(
    app,
    "hello",
    "Refused the link: it is not a link of the form pico-next://connect?port=<port>&token=<token>",
  );
  expect(stored(store)).toStrictEqual(server.endpoint);
  await server.stop();
});

it("says why it cannot read the link it opened with, then connects to the stored endpoint", async () => {
  const server = await served("hello");
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  const app = launched({
    ...phone(store).platform,
    initialUrl: () => Promise.reject(new Error("no activity")),
  });
  await server.shownIn(app, "hello", "Cannot read the link the app opened with: no activity");
  await server.stop();
});

it("says why it cannot read the stored endpoint, and how to connect", async () => {
  const app = launched(phone(keychain({ read: "the keychain is locked" })).platform);
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "Cannot read the stored endpoint from the keychain: the keychain is locked" + notConnected,
    ),
  );
});

it("connects to a link's endpoint that the keychain cannot save, saying the next launch needs the link again", async () => {
  const server = await served("hello");
  const app = launched(phone(keychain({ write: "the keychain is locked" }), server.link).platform);
  await server.shownIn(
    app,
    "hello",
    "Cannot save the endpoint to the keychain, so the next launch needs the link again: the keychain is locked",
  );
  await server.stop();
});

// What react-native-web writes for a #rrggbb color.
const rgba = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${r}, ${g}, ${b}, 1.00)`;
};

it("keeps what it shows under a banner once the connection is lost, in the colors of the scheme the phone switches to", async () => {
  const server = await served({
    t: "Theme",
    p: { dark: { colors: { card: "#073642" } }, light: { colors: { card: "#fdf6e3" } } },
    c: [{ t: "View", p: { style: { backgroundColor: "$card" } }, c: ["card"] }],
  });
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "card");
  await server.stop();
  await vi.waitFor(() =>
    expect(app.text()).toBe("lost the connection to pico/server: its websocket closedcard"),
  );
  const card = () => holderOf(app.container, "card").style.backgroundColor;
  try {
    Appearance.setColorScheme("dark");
    await vi.waitFor(() => expect(card()).toBe(rgba("#073642")));
    Appearance.setColorScheme("light");
    await vi.waitFor(() => expect(card()).toBe(rgba("#fdf6e3")));
  } finally {
    Appearance.setColorScheme("unspecified");
  }
});

// The websocket of React Native on iOS fails this way when nothing listens on the port.
it("says nothing listens on the stored endpoint's port when the phone's websocket says so", async () => {
  const server = await served("hello");
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  await server.stop();
  const app = launched(phone(store, null, failing("error", refused)).platform);
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      new NotRunning({ reason: { _tag: "NothingListens", port: server.endpoint.port } }).message,
    ),
  );
});

it("calls the action of a pressed Pressable on the server once, and shows what the server sends back", async () => {
  const ping = { action: "acme/app/ping", input: {} };
  const view = (pings: number) =>
    snapshot({ t: "Pressable", p: { onPress: { call: ping } }, c: ["Ping"] }, `pings: ${pings}`);
  const server = await served("", {
    sends: { [ping.action]: (calls) => ({ action: root.action, value: view(calls) }) },
  });
  const app = launched(phone(keychain(), server.link).platform);
  await server.sentUntil(app, root.action, view(0), "Pingpings: 0");
  app.press("Ping");
  await vi.waitFor(() => expect(app.text()).toBe("Pingpings: 1"));
  expect(server.calls).toStrictEqual([ping]);
  await server.stop();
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

it("switches tabs that the server's device code draws without calling the server", async () => {
  const fetch = { action: "acme/app/device", input: {} };
  const alpha = { action: "acme/alpha/view", input: {} };
  const beta = { action: "acme/beta/view", input: {} };
  const server = await served(
    {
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
    },
    { answers: { [fetch.action]: tabs } },
  );
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "AlphaBeta");
  await server.sentUntil(app, alpha.action, snapshot("alpha's view"), "AlphaBetaalpha's view");
  expect(server.calls).toStrictEqual([fetch]);
  expect(server.subscriptions).toStrictEqual([root, alpha]);
  app.press("Beta");
  await server.sentUntil(app, beta.action, snapshot("beta's view"), "AlphaBetabeta's view");
  expect(server.calls).toStrictEqual([fetch]);
  expect(server.subscriptions).toStrictEqual([root, alpha, beta]);
  await server.stop();
});

// The element whose first child shows the given text.
const holderOf = (container: HTMLElement, text: string) => {
  const label = [...container.querySelectorAll<HTMLElement>("*")].find(
    (each) => each.textContent === text && each.children.length === 0,
  );
  const holder = label?.parentElement;
  if (holder === null || holder === undefined) throw new Error(`nothing holds ${text}`);
  return holder;
};

// The paddings of the elements around the given one, nearest first.
const paddingsAround = (element: HTMLElement) => {
  const paddings: Array<string> = [];
  for (let at = element.parentElement; at !== null; at = at.parentElement)
    if (at.style.paddingTop !== "") paddings.push(at.style.paddingTop);
  return paddings;
};

it("keeps what it shows out of the phone's strips, which the root's Theme paints, or the shell under a banner", async () => {
  const server = await served({ t: "Theme", p: {}, c: [{ t: "Text", c: ["themed"] }] });
  const { platform, open } = phone(keychain(), server.link);
  const app = launched(platform);
  await server.shownIn(app, "themed");
  const surface = holderOf(app.container, "themed").style;
  expect([
    surface.marginTop,
    surface.paddingTop,
    surface.marginBottom,
    surface.paddingBottom,
  ]).toEqual(["-47px", "47px", "-34px", "34px"]);
  expect(paddingsAround(holderOf(app.container, "themed"))).toContain("47px");
  open("pico-next://pair");
  await vi.waitFor(() => expect(holderOf(app.container, "themed").style.paddingTop).toBe("0px"));
  expect(holderOf(app.container, "themed").style.paddingBottom).toBe("34px");
  await server.stop();
});

it("draws Svg nodes with the phone's own Svg", async () => {
  const server = await served({ t: "Svg", p: { xml: "<svg/>", width: 8, height: 4 } });
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "the phone's svg 8x4");
  await server.stop();
});

const svg = (body: string) => ({
  t: "Svg",
  p: {
    xml: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`,
    width: 8,
    height: 4,
  },
});

it("draws an SVG that refers only to its own elements and to data: URIs", async () => {
  const server = await served(
    svg(
      '<defs><rect id="a" width="1" height="1"/></defs><use href="#a"/><g><image xlink:href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/></g>',
    ),
  );
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "the phone's svg 8x4");
  await server.stop();
});

const external = (reference: string) =>
  `Cannot show an SVG: it refers to "${reference}", which is not a data: URI or a #id in the SVG, so it was not drawn`;

it("shows a placeholder for an SVG that refers to anything else, and leaves it undrawn", async () => {
  const server = await served({
    t: "View",
    c: [
      svg('<image href="http://127.0.0.1:9/pixel.png" width="1" height="1"/>'),
      svg('<g><image xlink:href="https://example.test/pixel.png" width="1" height="1"/></g>'),
      svg('<use href="other.svg#a"/>'),
      { t: "Text", c: ["beside"] },
    ],
  });
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(
    app,
    external("http://127.0.0.1:9/pixel.png") +
      external("https://example.test/pixel.png") +
      external("other.svg#a") +
      "beside",
  );
  await server.stop();
});

it("shows a placeholder for an SVG whose markup does not parse", async () => {
  const server = await served({ t: "View", c: [svg("<rect>"), { t: "Text", c: ["beside"] }] });
  const { platform } = phone(keychain(), server.link);
  const app = launched({
    ...platform,
    svg: {
      ...platform.svg,
      parse: () => {
        throw new Error("Unexpected end of input");
      },
    },
  });
  await server.shownIn(
    app,
    "Cannot show an SVG: its markup does not parse: Unexpected end of input" + "beside",
  );
  await server.stop();
});

it("shows a placeholder for an SVG whose markup holds no element", async () => {
  const server = await served({
    t: "View",
    c: [
      { t: "Svg", p: { xml: "<!-- nothing -->", width: 8, height: 4 } },
      { t: "Text", c: ["beside"] },
    ],
  });
  const { platform } = phone(keychain(), server.link);
  // react-native-svg's parse returns null for such markup and never calls its middleware.
  const app = launched({ ...platform, svg: { ...platform.svg, parse: () => {} } });
  await server.shownIn(
    app,
    "Cannot show an SVG: its markup does not parse: it holds no element" + "beside",
  );
  await server.stop();
});

it("names every root the server answers with when it answers with more than one", async () => {
  const scope = Scope.makeUnsafe();
  const roots = [
    { action: "acme/one/root", input: {} },
    { action: "acme/two/root", input: {} },
  ];
  const server = await Effect.runPromise(fakeServer(roots).pipe(Scope.provide(scope)));
  const { port, token } = server.endpoint;
  const app = launched(
    phone(keychain(), `pico-next://connect?port=${port}&token=${token}`).platform,
  );
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "2 UI roots answered, so this window shows none of them: acme/one/root, acme/two/root. Turn off the plugins that add all but one of them.",
    ),
  );
  await Effect.runPromise(Scope.close(scope, Exit.void));
});
