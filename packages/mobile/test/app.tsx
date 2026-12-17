// A phone for the app to run on, in a DOM, with a keychain, links and a front a test controls, and
// stand-in pico/servers to connect to.
import { Text } from "react-native";
import { createRoot } from "react-dom/client";
import { afterEach, expect, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  App,
  type Keychain,
  type OpenSocket,
  type Platform,
  type SvgElement,
  storedEndpoint,
} from "@usepico/mobile/app";
import { type Answers, fakeServer } from "./server.ts";
import { memorySql } from "./sqlite.ts";

export const root = { action: "acme/app/root", input: {} };
export const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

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

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const sha256 = async (text: string) =>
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
    sha256,
    openSocket,
    sql: memorySql(),
    foreground: {
      active: () => active,
      onChange: (hear) => {
        watchers.add(hear);
        return () => watchers.delete(hear);
      },
    },
    svg: {
      parse: (xml, inspect) => inspect(parseSvg(xml)),
      Draw: ({ width, height }) => <Text>{`the phone's svg ${width}x${height}`}</Text>,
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

export const snapshot = (...nodes: ReadonlyArray<Schema.Json>) => ({
  _tag: "Snapshot",
  rows: nodes.map((node, index) => ({ key: `row${index}`, order: String(index), node })),
});

export const served = async (row: Schema.Json, answers: Answers = {}) => {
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

// Two tabs whose press only changes the view the device subscribes to, as pico/layout's Tabs does.
export const tabs = `module.exports.Tabs = function (props, host) {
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
