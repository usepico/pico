// A stand-in daemon behind the renderer's Client, and a DOM to render the renderer into.
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type * as Schema from "effect/Schema";
import type { Call, Outcome } from "@usepico/ui-api";
import {
  type Client,
  type ClientStore,
  clientStore,
  type DragKit,
  Roots,
  type Subscriber,
} from "@usepico/renderer";
import {
  type AnyTree,
  makeModules,
  RendererContext,
  SvgImage,
  TreeView,
} from "@usepico/renderer/testing";
import { sqliteDriver } from "./sqlite.ts";

type Answer = (input: Schema.Json) => Outcome | Promise<Outcome>;

export const fakeDaemon = (actions: Readonly<Record<string, Answer>> = {}) => {
  const calls: Array<Call> = [];
  const subscriptions: Array<{ readonly call: Call; readonly to: Subscriber; open: boolean }> = [];
  const hex = (bytes: ArrayBuffer) =>
    [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const client: Client = {
    call: (call) => {
      calls.push(call);
      const answer = actions[call.action];
      return Promise.resolve(
        answer === undefined
          ? {
              _tag: "Failure",
              error: { code: "invalid", message: `unknown action ${call.action}` },
            }
          : answer(call.input),
      );
    },
    subscribe: (call, to) => {
      const subscription = { call, to, open: true };
      subscriptions.push(subscription);
      return () => {
        subscription.open = false;
      };
    },
    sha256: async (text) =>
      hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  };
  const open = (action: string) =>
    subscriptions.filter((each) => each.open && each.call.action === action);
  const send = (action: string, value: unknown) => {
    const to = open(action);
    if (to.length === 0) throw new Error(`no open subscription to ${action}`);
    for (const each of to) each.to.item(value);
  };
  const end = (action: string, problem: string) => {
    for (const each of open(action)) each.to.end(problem);
  };
  // What the renderer hears when a new connection subscribes again.
  const restart = (action: string) => {
    for (const each of open(action)) each.to.restart();
  };
  return { client, calls, subscriptions, open, send, end, restart };
};

export const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

// A store on a database of its own in memory, as a shell gives Roots.
export const freshStore = () => clientStore(sqliteDriver());

export const shown = (
  roots: ReadonlyArray<Call>,
  client: Client,
  store: ClientStore = freshStore(),
  drag?: DragKit,
) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  root.render(<Roots roots={roots} client={client} store={store} drag={drag} />);
  return {
    container,
    rerender: (next: Client) =>
      root.render(<Roots roots={roots} client={next} store={store} drag={drag} />),
    text: () => container.textContent ?? "",
    buttons: () => [...container.querySelectorAll<HTMLElement>('[role="button"]')],
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
};

export const snapshot = (...nodes: ReadonlyArray<unknown>) => ({
  _tag: "Snapshot",
  rows: nodes.map((node, index) => ({ key: `row${index}`, order: String(index), node })),
});

// The color react-native-web writes for a #rrggbb color.
export const rgba = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${r}, ${g}, ${b}, 1.00)`;
};

export const styleOf = (container: HTMLElement, text: string) => {
  const element = [...container.querySelectorAll<HTMLElement>("*")].find(
    (each) => each.textContent === text && each.children.length === 0,
  );
  if (element === undefined) throw new Error(`no element shows ${text}`);
  return element.style;
};

// Renders the given elements with the renderer's context, as Roots gives it to the nodes inside.
export const inRenderer = (client: Client, children: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const store = freshStore();
  root.render(
    <RendererContext.Provider
      value={{ client, modules: makeModules(client, store), store, Svg: SvgImage }}
    >
      {children}
    </RendererContext.Provider>,
  );
  return {
    container,
    text: () => container.textContent ?? "",
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
};

// A fault the test injects: a tree that renders as the renderer does, except the text "fault",
// which throws while it renders.
export const Faulty = ({ tree }: { readonly tree: AnyTree }) => {
  if (tree === "fault") throw new Error("injected fault");
  return <TreeView tree={tree} />;
};
