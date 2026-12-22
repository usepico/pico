// Shows pico/conversation-ui's Conversation in a happy-dom element the way the window does: every
// given UI plugin's Features in the root's context, their rows hook handlers and Features in
// UiPlugin.Loaded, which the test can change, over a Daemon double whose follow the test feeds and
// whose pico/loop/send calls it records.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Conversation } from "@usepico/conversation-ui/api";
import conversationUi from "@usepico/conversation-ui/ui";
import { Entry, SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement, HTMLTextAreaElement, Window } from "happy-dom";

export type SendInput = { readonly session: string; readonly id: string; readonly text: string };
export type SendAnswer =
  | { readonly _tag: "Sent"; readonly seq: number }
  | { readonly _tag: "Duplicate"; readonly seq: number }
  | { readonly _tag: "NoSession" }
  | DaemonFailed;

export const sessionId = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);

let seq = 0;
export const entry = (
  session: SessionId,
  kind: string,
  data: Schema.Json,
  key: string | null = null,
  at = 0,
) => Schema.decodeUnknownSync(Entry)({ seq: ++seq, session, at, kind, key, data });

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Conversation.render(h, {
      key: "conversation",
      props: { session: h.props.session },
      fallback: () => h.p("Loading the Feature"),
    }),
});

const contributionsOf = (plugins: ReadonlyArray<UiPlugin.Defined>): UiPlugin.Contributions => ({
  features: new Set(
    plugins.flatMap(({ api }) => api.features.map((feature) => feature[Feature.TypeId].name)),
  ),
  handlers: plugins.flatMap(({ api, hooks }) =>
    hooks.map((handler) => ({ ...handler, plugin: api.name })),
  ),
});

export const daemonDouble = Effect.gen(function* () {
  const follow = yield* Queue.unbounded<Entry>();
  const sent: Array<SendInput> = [];
  const answers: Array<SendAnswer> = [];
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: SendInput) => {
      if (action.name !== "pico/loop/send")
        return Effect.die(`the double answers no ${action.name}`);
      sent.push(input);
      const answer = answers.shift() ?? { _tag: "Sent", seq: 1 };
      return "message" in answer || "reason" in answer
        ? Effect.fail(answer)
        : Effect.succeed(answer);
    }) as never,
    subscribe: ((action: { readonly name: string }) =>
      action.name === "pico/transcript/follow"
        ? // The window's connection delivers a replay one entry at a time, about 2 ms apart.
          Stream.fromQueue(follow).pipe(Stream.tap(() => Effect.sleep("1 millis")))
        : Stream.die(`the double answers no ${action.name}`)) as never,
  });
  return {
    daemon,
    sent,
    follow: (entries: ReadonlyArray<Entry>) => Queue.offerAll(follow, entries),
    answerNext: (answer: SendAnswer) => Effect.sync(() => void answers.push(answer)),
  };
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Shows the session's Conversation with conversation-ui and the other UI plugins loaded, and answers
// the element and a way to load another set of UI plugins, as the window does when plugins change.
export const show = (
  double: Effect.Success<typeof daemonDouble>,
  session: SessionId,
  others: ReadonlyArray<UiPlugin.Defined> = [],
) =>
  Effect.gen(function* () {
    const all = [conversationUi, ...others];
    const loaded = yield* SubscriptionRef.make(contributionsOf(all));
    const services = Layer.mergeAll(
      Query.layer(),
      Layer.succeed(Daemon, double.daemon),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: SubscriptionRef.changes(loaded) }),
    );
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(services))),
    );
    // The first plugin's Features win, as the window's first by plugin name do.
    const context = contexts.reduceRight<Context.Context<Conversation>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<Conversation>,
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { session }, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    return {
      element,
      load: (plugins: ReadonlyArray<UiPlugin.Defined>) =>
        SubscriptionRef.set(loaded, contributionsOf([conversationUi, ...plugins])),
    };
  });

// Lets the window's fibers run, and the test clock move 5 ms, until check holds, or a thousand times.
export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

// The texts of the element's innermost elements, one space apart.
const textsOf = (element: DomElement): string =>
  element.children.length === 0
    ? (element.textContent ?? "")
    : [...element.children].map(textsOf).join(" ");

// Each top-level row of the conversation as its type and its text.
export const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll('[aria-label="Conversation"] > ol > li')].map(
    (row) => `${row.getAttribute("data-type")}: ${textsOf(row)}`,
  );

export const click = (element: DomElement, selector: string) => {
  const button = element.querySelector(selector);
  if (button === null) throw new Error(`nothing matches ${selector}`);
  (button as unknown as { click: () => void }).click();
};

export const clickText = (element: DomElement, text: string) => {
  const button = [...element.querySelectorAll("button")].find((each) => each.textContent === text);
  if (button === undefined) throw new Error(`no button says ${text}`);
  (button as unknown as { click: () => void }).click();
};

export const messageField = (element: DomElement) =>
  element.querySelector("textarea") as HTMLTextAreaElement | null;

export const typeInto = (field: HTMLTextAreaElement, text: string) => {
  field.value = text;
  field.dispatchEvent(new dom.Event("input", { bubbles: true }));
};

// Presses Enter in the field with the given details, and answers whether the page cancelled the
// browser's own handling, which would insert a new line.
export const pressEnter = (
  field: HTMLTextAreaElement,
  details: {
    readonly shiftKey?: boolean;
    readonly isComposing?: boolean;
    readonly keyCode?: number;
  },
) => {
  const event = new dom.KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...details,
  });
  field.dispatchEvent(event);
  return event.defaultPrevented;
};

// Counts the times the page changes the rows of a list in the element, from now until the scope
// ends.
export const listRenders = (element: DomElement) =>
  Effect.gen(function* () {
    let renders = 0;
    const observer = new dom.MutationObserver((records) => {
      if (records.some(({ target }) => (target as DomElement).tagName === "OL")) renders++;
    });
    observer.observe(element as never, { childList: true, subtree: true });
    yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));
    return () => renders;
  });
