// @vitest-environment happy-dom
import { Appearance } from "react-native";
import { expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { fakeServer } from "../test/server.ts";
import { failing, refused } from "../test/sockets.ts";
import { memorySql } from "../test/sqlite.ts";
import { notConnected, storeEndpoint } from "@usepico/mobile/app";
import {
  keychain,
  launched,
  phone,
  root,
  served,
  sha256,
  snapshot,
  stored,
  tabs,
} from "../test/app.tsx";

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
  const seen: Array<string> = [];
  const observer = new MutationObserver(() => seen.push(app.text()));
  observer.observe(app.container, { childList: true, subtree: true, characterData: true });
  await server.stop();
  // Later attempts replace the first banner with why each failed.
  await vi.waitFor(() =>
    expect(seen).toContain(
      "lost the connection to pico/server: its websocket closed. Attempting to reconnect...card",
    ),
  );
  observer.disconnect();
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
      `pico/server is not running: nothing listens on port ${server.endpoint.port}. Attempting to connect...`,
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

// react-native-web keeps the onLayout it fires on the element it draws; happy-dom lays nothing out,
// so the test places the element by the offsets react-native-web measures and fires it as a browser
// would.
const layOut = (element: Element, x: number, width: number) => {
  const offsets = { offsetLeft: x, offsetTop: 0, offsetWidth: width, offsetHeight: 20 };
  for (const [name, value] of Object.entries(offsets))
    Object.defineProperty(element, name, { value, configurable: true });
  const handler: unknown = Reflect.get(element, "__reactLayoutHandler");
  if (typeof handler === "function")
    handler({ nativeEvent: { layout: { x, y: 0, width, height: 20 }, target: element } });
};

it.each([
  [
    "refers to another file",
    svg('<image href="http://127.0.0.1:9/pixel.png" width="1" height="1"/>'),
    external("http://127.0.0.1:9/pixel.png"),
  ],
  [
    "does not parse",
    svg("<rect>"),
    "Cannot show an SVG: its markup does not parse: Unexpected end of input",
  ],
])("reveals the placeholder of an SVG that %s in a ScrollView", async (_, rejected, shown) => {
  const server = await served({
    t: "ScrollView",
    p: { horizontal: true, reveal: "svg" },
    c: [
      ...Array.from({ length: 10 }, (_, at) => ({ t: "View", k: `t${at}`, c: [`t${at}`] })),
      { ...rejected, k: "svg" },
    ],
  });
  const { platform } = phone(keychain(), server.link);
  const app = launched({
    ...platform,
    svg: {
      ...platform.svg,
      parse: (xml, inspect) => {
        if (xml.includes("<rect>")) throw new Error("Unexpected end of input");
        platform.svg.parse(xml, inspect);
      },
    },
  });
  await server.shownIn(app, Array.from({ length: 10 }, (_, at) => `t${at}`).join("") + shown);
  const content = [...app.container.querySelectorAll("*")].find(
    (element) => element.children.length === 11,
  );
  const scroller = content?.parentElement;
  if (content == null || scroller == null) throw new Error("the row is not drawn");
  [...content.children].forEach((child, at) => layOut(child, at * 100, 100));
  layOut(scroller, 0, 400);
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(700));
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
