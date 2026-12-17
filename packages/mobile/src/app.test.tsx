// @vitest-environment happy-dom
import { Text } from "react-native";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { fakeServer } from "../test/server.ts";
import {
  App,
  type Keychain,
  notConnected,
  type Platform,
  storedEndpoint,
  storeEndpoint,
} from "@usepico/mobile/app";

const root = { action: "acme/app/root", input: {} };
const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

const keychain = (): Keychain => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
};

// A phone whose app opens with the given link, or none, and later receives the links a test sends.
const phone = (store: Keychain, initial: string | null = null) => {
  const listeners = new Set<(url: string) => void>();
  const platform: Platform = {
    keychain: store,
    initialUrl: () => Promise.resolve(initial),
    onUrl: (hear) => {
      listeners.add(hear);
      return () => listeners.delete(hear);
    },
    sha256: () => Promise.reject(new Error("unused")),
    Svg: ({ width, height }) => <Text>{`the phone's svg ${width}x${height}`}</Text>,
  };
  return { platform, open: (url: string) => listeners.forEach((hear) => hear(url)) };
};

const launched = (platform: Platform) => {
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  view.render(<App platform={platform} insets={insets} />);
  const quit = () => view.unmount();
  unmounts.push(quit);
  return { container, text: () => container.textContent ?? "", quit };
};

const served = async (row: Schema.Json) => {
  const scope = Scope.makeUnsafe();
  const server = await Effect.runPromise(fakeServer([root]).pipe(Scope.provide(scope)));
  const { port, token } = server.endpoint;
  return {
    endpoint: server.endpoint,
    calls: server.calls,
    link: `pico-next://connect?port=${port}&token=${token}`,
    // Sends the root's rows until the app shows them, since the app subscribes when it connects.
    shownIn: (app: { readonly text: () => string }, text: string, before = "") =>
      vi.waitFor(
        async () => {
          await Effect.runPromise(
            server.send(root.action, {
              _tag: "Snapshot",
              rows: [{ key: "a", order: "0", node: row }],
            }),
          );
          expect(app.text()).toBe(before + text);
        },
        { timeout: 5000 },
      ),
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
  expect(storedEndpoint(store)).toStrictEqual(server.endpoint);
  first.quit();
  const second = launched(phone(store).platform);
  await server.shownIn(second, "hello");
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
  expect(storedEndpoint(store)).toStrictEqual(two.endpoint);
  open("pico-next://connect?port=1&token=short");
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "Refused the link: token: expected the 43 base64url characters of a token" + "two",
    ),
  );
  expect(storedEndpoint(store)).toStrictEqual(two.endpoint);
  await one.stop();
  await two.stop();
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
  expect(storedEndpoint(store)).toStrictEqual(server.endpoint);
  await server.stop();
});

it("keeps what it shows under a banner once the connection is lost", async () => {
  const server = await served("hello");
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "hello");
  await server.stop();
  await vi.waitFor(() =>
    expect(app.text()).toBe("lost the connection to pico/server: its websocket closedhello"),
  );
});

// How the websocket fails differs by platform; connect.test.ts reads what iOS gives.
it("says why the stored endpoint is unreachable", async () => {
  const server = await served("hello");
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  await server.stop();
  const app = launched(phone(store).platform);
  await vi.waitFor(() =>
    expect(app.text()).toMatch(
      new RegExp(`^cannot reach pico/server on port ${server.endpoint.port}: `),
    ),
  );
});

it("calls the action of a pressed Pressable on the server once", async () => {
  const ping = { action: "acme/app/ping", input: {} };
  const server = await served({ t: "Pressable", p: { onPress: { call: ping } }, c: ["Ping"] });
  const app = launched(phone(keychain(), server.link).platform);
  await server.shownIn(app, "Ping");
  app.container.querySelector<HTMLElement>('[role="button"]')?.click();
  await vi.waitFor(() => expect(server.calls).toStrictEqual([ping]));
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
