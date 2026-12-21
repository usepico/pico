// Shows pico/sessions' Features from its ./ui module in a happy-dom element, over a Daemon double
// whose streams the test feeds and whose pico/loop/send calls it records, and a Layout that records
// each open.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { SessionChat, SessionTree } from "@usepico/sessions/features";
import { layer } from "@usepico/sessions/ui";
import { Entry, SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Layout } from "@usepico/ui/client";
import { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement, HTMLTextAreaElement, Window } from "happy-dom";

type Pair = { readonly parent: SessionId; readonly child: SessionId };
type Listed = { readonly id: SessionId; readonly cwd: string };

export type Opened = Parameters<typeof Layout.make>[0];
export type SendInput = { readonly session: string; readonly id: string; readonly text: string };
export type SendAnswer =
  | { readonly _tag: "Sent"; readonly seq: number }
  | { readonly _tag: "Duplicate"; readonly seq: number }
  | { readonly _tag: "NoSession" }
  | DaemonFailed;

export const sessionId = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);

export const workspace = (n: number, name: string, archived = false) =>
  Schema.decodeUnknownSync(Workspace)({
    id: `01KDVDNA006WS0A7AS7VS1W0W${n}`,
    name,
    projects: [`/tmp/${name}`],
    archived,
  });

let seq = 0;
export const entry = (
  session: SessionId,
  kind: string,
  data: Schema.Json,
  key: string | null = null,
) => Schema.decodeUnknownSync(Entry)({ seq: ++seq, session, at: 0, kind, key, data });

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: Schema.NullOr(SessionId) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.props.session === null
      ? SessionTree.render(h, {
          key: "tree",
          props: {},
          fallback: () => h.p("Loading the Feature"),
        })
      : SessionChat.render(h, {
          key: "chat",
          props: { session: h.props.session },
          fallback: () => h.p("Loading the Feature"),
        }),
});

export const daemonDouble = Effect.gen(function* () {
  const open = yield* SubscriptionRef.make<ReadonlyArray<Workspace>>([]);
  const archived = yield* SubscriptionRef.make<ReadonlyArray<Workspace>>([]);
  const members = new Map<string, SubscriptionRef.SubscriptionRef<ReadonlyArray<SessionId>>>();
  const children = yield* SubscriptionRef.make<ReadonlyArray<Pair>>([]);
  const sessions = yield* SubscriptionRef.make<ReadonlyArray<Listed>>([]);
  const follow = yield* Queue.unbounded<Entry>();
  const sent: Array<SendInput> = [];
  const answers: Array<SendAnswer> = [];
  const opened: Array<Opened> = [];
  const membersOf = (id: string) => {
    const found = members.get(id);
    if (found !== undefined) return found;
    const made = Effect.runSync(SubscriptionRef.make<ReadonlyArray<SessionId>>([]));
    members.set(id, made);
    return made;
  };
  const changes = (name: string, input: Record<string, unknown>): Stream.Stream<unknown> => {
    switch (name) {
      case "pico/workspaces/watch":
        return SubscriptionRef.changes(input["archived"] === true ? archived : open);
      case "pico/workspaces/sessions":
        return SubscriptionRef.changes(membersOf(String(input["workspace"])));
      case "pico/sessions/children":
        return SubscriptionRef.changes(children);
      case "pico/transcript/sessions":
        return SubscriptionRef.changes(sessions);
      case "pico/transcript/follow":
        // The window's connection delivers a replay one entry at a time, about 2 ms apart.
        return Stream.fromQueue(follow).pipe(Stream.tap(() => Effect.sleep("1 millis")));
      default:
        return Stream.die(`the double answers no ${name}`);
    }
  };
  const daemon = Layer.succeed(
    Daemon,
    Daemon.of({
      call: ((action: { readonly name: string }, input: SendInput) => {
        if (action.name !== "pico/loop/send")
          return Effect.die(`the double answers no ${action.name}`);
        sent.push(input);
        const answer = answers.shift() ?? { _tag: "Sent", seq: 1 };
        return "message" in answer || "reason" in answer
          ? Effect.fail(answer)
          : Effect.succeed(answer);
      }) as never,
      subscribe: ((action: { readonly name: string }, input: Record<string, unknown>) =>
        changes(action.name, input)) as never,
    }),
  );
  const layout = Layout.toLayer((args) => Effect.sync(() => void opened.push(args)));
  return {
    set: {
      workspaces: (list: ReadonlyArray<Workspace>) =>
        Effect.andThen(
          SubscriptionRef.set(
            open,
            list.filter((each) => !each.archived),
          ),
          SubscriptionRef.set(
            archived,
            list.filter((each) => each.archived),
          ),
        ),
      members: (id: string, ids: ReadonlyArray<SessionId>) =>
        SubscriptionRef.set(membersOf(id), ids),
      children: (pairs: ReadonlyArray<Pair>) => SubscriptionRef.set(children, pairs),
      sessions: (list: ReadonlyArray<Listed>) => SubscriptionRef.set(sessions, list),
    },
    follow: (entries: ReadonlyArray<Entry>) => Queue.offerAll(follow, entries),
    answerNext: (answer: SendAnswer) => Effect.sync(() => void answers.push(answer)),
    sent,
    opened,
    layer: layer.pipe(Layer.provide(Layer.mergeAll(Query.layer(), daemon, layout))),
  };
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Shows the tree, or with a session that session's chat, in a new element of the document.
export const show = (built: Layer.Layer<SessionTree | SessionChat>, session: SessionId | null) =>
  Effect.gen(function* () {
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = yield* Layer.build(built);
    yield* BrowserHost.mountEffect(Root, { session }, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    return element;
  });

// Lets the window's fibers run, and the test clock move 5 ms, until check holds, or a thousand times.
export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

type Outline = ReadonlyArray<string | Outline>;

// Each list item as its button's text, followed by the outline of the items nested in it.
const itemsOf = (list: DomElement | null): Outline =>
  list === null
    ? []
    : [...list.children].flatMap((item) => {
        const label = item.querySelector(":scope > button")?.textContent ?? "";
        const nested = item.querySelector(":scope > ul");
        return nested === null ? [label] : [label, itemsOf(nested)];
      });

// Each group of the tree as its heading and its sessions.
export const treeOf = (element: DomElement): Outline =>
  [...element.querySelectorAll("nav > section")].map((group) => [
    group.querySelector("h2")?.textContent ?? "",
    ...itemsOf(group.querySelector(":scope > ul")),
  ]);

// Every session label the tree shows from now on, recorded at each change of the element.
export const labelsSeen = (element: DomElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const seen = new Set<string>();
      const record = () => {
        for (const button of element.querySelectorAll("nav button")) seen.add(button.textContent);
      };
      const observer = new dom.MutationObserver(record);
      observer.observe(element as never, { subtree: true, childList: true, characterData: true });
      record();
      return { seen, observer };
    }),
    ({ observer }) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.map(({ seen }) => seen));

// Each row of the chat as the texts of its parts.
export const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll("ol > li")].map((row) =>
    [...row.children].map((part) => part.textContent).join(" | "),
  );

export const seqsOf = (element: DomElement) =>
  [...element.querySelectorAll("ol > li")].map((row) => Number(row.getAttribute("data-seq")));

export const click = (element: DomElement, selector: string) => {
  const button = element.querySelector(selector);
  if (button === null) throw new Error(`nothing matches ${selector}`);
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

export const textOf = (element: DomElement, selector: string) =>
  element.querySelector(selector)?.textContent;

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
