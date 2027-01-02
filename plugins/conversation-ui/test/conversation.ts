// Shows pico/conversation-ui's Conversation in a happy-dom element the way the window does: every
// given UI plugin's Features in the root's context and their rows hook handlers in UiPlugin.Loaded,
// which the test can change while the root keeps its context, over doubles of the window's Entries,
// which the test fills and whose loads it records, and of Daemon, whose pico/models/list and
// pico/loop/send calls it records.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { composerUi, sendDouble, settled } from "@usepico/composer-ui/testing";
import { Conversation, NewWorkspace, NewWorkspaceEvent } from "@usepico/conversation-ui/api";
import { outlined, withoutNative } from "@usepico/conversation-ui/outline";
import { s1 } from "@usepico/conversation-ui/testing";
import conversationUi from "@usepico/conversation-ui/ui";
import type { ModelsApi } from "@usepico/models/api";
import { Entry, SessionId } from "@usepico/transcript/api";
import {
  Arrivals,
  Daemon,
  type Drafts,
  type DaemonFailed,
  Entries,
  type EntriesFailed,
  EntriesLoading,
  FolderDialog,
  Layout,
  UiPlugin,
} from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";

export type DetailsInput = {
  readonly session: string;
  readonly seqs: ReadonlyArray<number>;
};

export type UnreadRow = {
  readonly session: SessionId;
  readonly mark: "needs you" | "running" | "failed" | "unread";
  readonly readThrough: number;
};
type UnreadInput = { readonly session: SessionId; readonly through: number };

type ModelList = typeof ModelsApi.actions.list;

// Above the seqs of s1Stored.
let seq = 100;
export const entry = (
  session: SessionId,
  kind: string,
  data: Schema.Json,
  key: string | null = null,
  at = 0,
) => Schema.decodeSync(Entry)({ seq: ++seq, session, at, kind, key, data });

export const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

export const reply = (
  at: number,
  content: ReadonlyArray<Schema.Json>,
  embeds?: ReadonlyArray<Schema.Json>,
) =>
  entry(
    s1,
    "model-result",
    {
      _tag: "Reply",
      model,
      content,
      stop: "end",
      usage,
      seen: 1,
      ...(embeds !== undefined && { embeds }),
    },
    null,
    at,
  );

let inputs = 0;
export const said = (text: string, at = 0) =>
  entry(
    s1,
    "input",
    { from: "pico/server", text },
    `01KDVDNAZ9GMVY4WD7SY5WW${String(++inputs).padStart(3, "0")}`,
    at,
  );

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

const FormRoot = Html.component({
  name: "FormRoot",
  props: Schema.Struct({}),
  model: Schema.Struct({ ended: Schema.NullOr(NewWorkspaceEvent) }),
  message: NewWorkspaceEvent,
}).make({
  init: () => ({ ended: null }),
  update: {
    Created: ($, event) => $.set({ ended: event }),
    Closed: ($, event) => $.set({ ended: event }),
  },
  view: (h, { ended }) =>
    h.div.children(
      ended === null
        ? NewWorkspace.render(h, {
            key: "form",
            props: {},
            onEmit: { Created: (event) => event, Closed: (event) => event },
            fallback: () => h.p("Loading the Feature"),
          })
        : `ended with ${ended._tag}`,
    ),
});

const contributionsOf = (plugins: ReadonlyArray<UiPlugin.Defined>): UiPlugin.Contributions => ({
  handlers: plugins.flatMap(({ api, hooks }) =>
    hooks.map((handler) => ({ ...handler, plugin: api.name })),
  ),
  commands: [],
  sidebars: [],
  tabs: [],
});

export const daemonDouble = Effect.gen(function* () {
  const held = yield* SubscriptionRef.make<ReadonlyArray<Entry> | null>(null);
  const ended = yield* Deferred.make<never, EntriesFailed>();
  const online = yield* SubscriptionRef.make(true);
  const stored = new Map<number, Entry>();
  const { call, ...sends } = sendDouble();
  const asked: Array<DetailsInput> = [];
  const failures: Array<string> = [];
  const lists: Array<ModelList["input"]["Type"]> = [];
  let models: ModelList["output"]["Type"] | DaemonFailed = [];
  const listing = yield* Latch.make(true);
  const answering = yield* Latch.make(true);
  const details = (input: DetailsInput) =>
    Effect.suspend(() => {
      asked.push(input);
      const message = failures.shift();
      if (message !== undefined) return Effect.succeed(EntriesLoading.Failed({ message }));
      return answering.whenOpen(
        Effect.suspend(() => {
          const full = input.seqs.flatMap((seq) => stored.get(seq) ?? []);
          return full.length < input.seqs.length
            ? Effect.succeed(EntriesLoading.Failed({ message: "it holds no such entry" }))
            : SubscriptionRef.update(
                held,
                (now) =>
                  now?.map((each) => {
                    const whole = full.find(({ seq }) => seq === each.seq);
                    return whole === undefined ? each : withoutNative(whole);
                  }) ?? null,
              ).pipe(Effect.as(null));
        }),
      );
    });
  const entries = Entries.of({
    of: () =>
      SubscriptionRef.changes(held).pipe(
        Stream.filter(Predicate.isNotNull),
        Stream.interruptWhen(Deferred.await(ended)),
      ),
    latest: () => Stream.die("the double answers no latest entry"),
    load: (session, seqs) =>
      SubscriptionRef.changes(online).pipe(
        Stream.switchMap((connected) =>
          connected
            ? Stream.concat(
                Stream.succeed<EntriesLoading | null>(EntriesLoading.Loading()),
                Stream.fromEffect(details({ session, seqs })),
              )
            : Stream.succeed(EntriesLoading.Offline()),
        ),
        Stream.takeUntil((loading) => loading === null || loading._tag === "Failed"),
      ),
  });
  const list = (input: ModelList["input"]["Type"]) =>
    Effect.gen(function* () {
      const connected = yield* SubscriptionRef.get(online);
      if (connected) lists.push(input);
      const answer: typeof models = connected
        ? models
        : { _tag: "Offline", reason: "pico/server stopped" };
      return yield* listing.whenOpen(
        "_tag" in answer ? Effect.fail(answer) : Effect.succeed(answer),
      );
    });
  const unread = yield* SubscriptionRef.make<ReadonlyArray<UnreadRow> | DaemonFailed>([]);
  const sessions = yield* SubscriptionRef.make(0);
  let listed: ReadonlyArray<{ readonly id: SessionId; readonly cwd: string }> = [];
  const reading = yield* Latch.make(true);
  const firstList = yield* Latch.make(true);
  const reads: Array<UnreadInput> = [];
  let readFailure: DaemonFailed | null = null;
  const subscribed: Array<string> = [];
  const archived = yield* SubscriptionRef.make<ReadonlyArray<SessionId>>([]);
  const states = yield* Latch.make(true);
  const statesFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
  const archives: Array<{ readonly session: string; readonly archived: boolean }> = [];
  const paused = yield* SubscriptionRef.make<ReadonlyArray<SessionId>>([]);
  const interrupts: Array<SessionId> = [];
  let interruptFailure: DaemonFailed | null = null;
  let archiveFailure: DaemonFailed | null = null;
  let away = false;
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: never) => {
      if (action.name === "pico/models/list") return list(input);
      if (action.name === "pico/loop/archive")
        return Effect.suspend(() => {
          const asked = input as { readonly session: SessionId; readonly archived: boolean };
          archives.push(asked);
          if (archiveFailure !== null) return Effect.fail(archiveFailure);
          return SubscriptionRef.update(archived, (now) => [
            ...now.filter((id) => id !== asked.session),
            ...(asked.archived ? [asked.session] : []),
          ]).pipe(Effect.as({ _tag: "Archived", seq: 1 }));
        });
      if (action.name === "pico/loop/interrupt")
        return Effect.suspend(() => {
          interrupts.push((input as { readonly session: SessionId }).session);
          if (interruptFailure !== null) return Effect.fail(interruptFailure);
          return SubscriptionRef.set(paused, []).pipe(Effect.as({ _tag: "Idle" }));
        });
      if (action.name === "pico/workspaces/list" && away)
        return Effect.fail({ _tag: "Offline", reason: "pico/server stopped" });
      if (action.name === "pico/workspaces/list") return Effect.succeed([]);
      if (action.name === "pico/unread/read")
        return Effect.suspend(() => {
          const asked = input as UnreadInput;
          const failure = readFailure;
          return reading.whenOpen(
            Effect.suspend(() => {
              if (failure !== null) return Effect.fail(failure);
              reads.push(asked);
              return Effect.succeed({ _tag: "Read", through: asked.through });
            }),
          );
        });
      return (call as typeof Daemon.Service.call)(action as never, input);
    }) as never,
    subscribe: ((action: { readonly name: string }) => {
      subscribed.push(action.name);
      if (action.name === "pico/loop/states")
        return Stream.unwrap(
          states.whenOpen(
            Effect.succeed(
              SubscriptionRef.changes(statesFailure).pipe(
                Stream.switchMap((failure) =>
                  failure === null
                    ? Stream.zipLatest(
                        SubscriptionRef.changes(archived),
                        SubscriptionRef.changes(paused),
                      ).pipe(
                        Stream.map(([archivedIds, pausedIds]) => [
                          ...archivedIds.map((session) => ({
                            session,
                            running: false,
                            paused: false,
                            needsUser: false,
                            end: null,
                            lastMessage: null,
                            archived: true,
                          })),
                          ...pausedIds.map((session) => ({
                            session,
                            running: true,
                            paused: true,
                            needsUser: false,
                            end: null,
                            lastMessage: null,
                            archived: false,
                          })),
                        ]),
                      )
                    : Stream.fail(failure),
                ),
              ),
            ),
          ),
        );
      return action.name === "pico/unread/list"
        ? SubscriptionRef.changes(unread).pipe(
            Stream.flatMap((rows) =>
              Array.isArray(rows) ? Stream.succeed(rows) : Stream.fail(rows),
            ),
          )
        : action.name === "pico/workspaces/watch"
          ? Stream.never
          : action.name === "pico/transcript/sessions"
            ? Stream.unwrap(
                firstList.whenOpen(
                  Effect.succeed(SubscriptionRef.changes(sessions).pipe(Stream.map(() => listed))),
                ),
              )
            : Stream.die(`the double answers no ${action.name}`);
    }) as never,
  });
  return {
    daemon,
    entries,
    ...sends,
    asked,
    // The rows pico/unread/list streams, or what its subscription fails with.
    unread: (rows: ReadonlyArray<UnreadRow> | DaemonFailed) => SubscriptionRef.set(unread, rows),
    // What pico/unread/read was called with and answered, in order.
    reads,
    // pico/unread/read answers once the latch is open.
    reading,
    // pico/transcript/sessions sends its first list once the latch is open.
    firstList,
    // pico/transcript/sessions lists these sessions from now on, and sends the list now.
    list: (now: typeof listed) =>
      Effect.andThen(
        Effect.sync(() => void (listed = now)),
        SubscriptionRef.update(sessions, (n) => n + 1),
      ),
    // A new connection: pico/transcript/sessions lists anew, as it does at each connection.
    connect: SubscriptionRef.update(sessions, (n) => n + 1),
    // What pico/unread/read fails with, or null while it answers.
    failReads: (failure: DaemonFailed | null) => Effect.sync(() => void (readFailure = failure)),
    // The name of each action the conversation subscribed to.
    subscribed,
    // The sessions pico/loop/states says are archived, which pico/loop/archive changes.
    archived: (ids: ReadonlyArray<SessionId>) => SubscriptionRef.set(archived, ids),
    // The sessions pico/loop/states says are paused, which pico/loop/interrupt ends.
    paused: (ids: ReadonlyArray<SessionId>) => SubscriptionRef.set(paused, ids),
    // The session of each call to pico/loop/interrupt, in order, and what it fails with, or null while it answers.
    interrupts,
    failInterrupt: (failure: DaemonFailed | null) =>
      Effect.sync(() => void (interruptFailure = failure)),
    // What pico/loop/archive was called with, in order.
    archives,
    // What pico/loop/archive fails with, or null while it answers.
    failArchive: (failure: DaemonFailed | null) =>
      Effect.sync(() => void (archiveFailure = failure)),
    // Whether a call to pico/workspaces/list fails with Offline, as any call does while pico is away.
    away: (now: boolean) => Effect.sync(() => void (away = now)),
    // pico/loop/states sends its first list once the latch is open.
    states,
    // What the open subscription to pico/loop/states and each later one fail with, or null while it answers.
    failStates: (failure: DaemonFailed | null) => SubscriptionRef.set(statesFailure, failure),
    // Commits the entries, which the device then holds as the outline sends them.
    commit: (committed: ReadonlyArray<Entry>) =>
      Effect.andThen(
        Effect.sync(() => {
          for (const each of committed) stored.set(each.seq, each);
        }),
        SubscriptionRef.update(held, (now) => {
          const last = now?.at(-1)?.seq ?? 0;
          return [...(now ?? []), ...committed.filter(({ seq }) => seq > last).map(outlined)];
        }),
      ),
    // Ends the session's entries, as when it is deleted.
    end: (why: EntriesFailed) => Deferred.fail(ended, why),
    forget: (seq: number) => Effect.sync(() => stored.delete(seq)),
    failLoadNext: (message: string) => Effect.sync(() => void failures.push(message)),
    // A load is answered once the latch is open.
    answering,
    lists,
    listModels: (answer: typeof models) => Effect.sync(() => void (models = answer)),
    // pico/models/list answers once the latch is open.
    listing,
    disconnect: SubscriptionRef.set(online, false),
    reconnect: SubscriptionRef.set(online, true),
  };
});

export const imageOf = (hash: string, width = 40, height = 20) => ({
  session: s1,
  hash: hash.repeat(64),
  mime: "image/png",
  width,
  height,
});

// A daemon whose pico/images/read answers one byte for each image, and the hashes it was asked for.
export const withImages = (double: Effect.Success<typeof daemonDouble>) => {
  const read: Array<string> = [];
  const call = ((action: { readonly name: string }, input: { readonly hash: string }) =>
    Effect.suspend((): Effect.Effect<unknown, unknown> => {
      if (action.name !== "pico/images/read")
        return double.daemon.call(action as never, input as never);
      read.push(input.hash.charAt(0));
      return Effect.succeed({ mime: "image/png", data: new Uint8Array([1]) });
    })) as never;
  return { read, double: { ...double, daemon: { ...double.daemon, call } } };
};

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Shows the session's Conversation with conversation-ui, composer-ui and the other UI plugins loaded,
// but for the Features in without, and answers the element and a way to load another set of UI plugins'
// hook handlers, as the window does when plugins change before it mounts the tab again.
export const show = (
  double: Effect.Success<typeof daemonDouble>,
  session: SessionId | null,
  others: ReadonlyArray<UiPlugin.Defined> = [],
  without: ReadonlyArray<{ readonly key: string }> = [],
  drafts: Layer.Layer<Drafts> = memoryDrafts(),
  dialog: FolderDialog | null = null,
  saved: Layer.Layer<never> = Layer.empty,
) =>
  Effect.gen(function* () {
    const all = [...others, conversationUi, composerUi];
    const opened: Array<Parameters<typeof Layout.make>[0]> = [];
    const loaded = yield* SubscriptionRef.make(contributionsOf(all));
    const services = Layer.mergeAll(
      Query.layer().pipe(Layer.provide(saved)),
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, double.entries),
      drafts,
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
      Layer.succeed(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
      Layer.succeed(FolderDialog, dialog),
    );
    const shared = Layer.succeedContext(yield* Layer.build(services));
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(shared))),
    );
    // The first plugin's Features win, as the window's first by plugin name do.
    const context = contexts.reduceRight<Context.Context<Conversation>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<Conversation>,
    );
    const given = Context.makeUnsafe<Conversation>(
      new Map([...context.mapUnsafe].filter(([key]) => without.every((each) => each.key !== key))),
    );
    const arrivals = yield* Queue.unbounded<unknown>();
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const mountPage = (opened: SessionId, into: DomElement) =>
      BrowserHost.mountEffect(Root, { session: opened }, into as never, {
        head: false,
      }).pipe(Effect.provideContext(Context.add(given, Arrivals, Stream.fromQueue(arrivals))));
    let root = session === null ? null : yield* mountPage(session, element);
    return {
      element,
      // Gives the page another session, as opening one in the same tab does.
      openSession: (next: SessionId) => root?.setProps({ session: next }),
      // Opens the page of a show that began with no session.
      openPage: (next: SessionId) =>
        mountPage(next, element.appendChild(dom.document.createElement("div")) as DomElement).pipe(
          Effect.map((mounted) => void (root = mounted)),
        ),
      opened,
      // Hands the tab the place an open request named, as the window does.
      arrive: (at: unknown) => Queue.offer(arrivals, at),
      // Shows the form for a new workspace as another plugin does.
      showForm: BrowserHost.mountEffect(
        FormRoot,
        {},
        element.appendChild(dom.document.createElement("div")) as never,
        { head: false, key: "form" },
      ).pipe(
        Effect.provideContext(given as Context.Context<never> as Context.Context<NewWorkspace>),
      ),
      load: (plugins: ReadonlyArray<UiPlugin.Defined>) =>
        SubscriptionRef.set(loaded, contributionsOf([conversationUi, ...plugins])),
    };
  });

// Lets the window's fibers run for a while, so that a call they were going to make is made.
export const idle = settled(() => false).pipe(Effect.asVoid);

// The texts of the element's innermost elements, one space apart.
const textsOf = (element: DomElement): string =>
  [...element.childNodes]
    .flatMap((node) => {
      if (node.nodeType === 3) return [node.textContent ?? ""];
      const child = node as DomElement;
      return child.tagName.toLowerCase() === "svg" || child.hasAttribute("data-footer")
        ? []
        : [textsOf(child)];
    })
    .filter((text) => text !== "")
    .join(" ");

// What names a button: its label where it has one, as a tool's button names the tool and shows its argument.
export const nameOf = (button: DomElement) =>
  button.getAttribute("aria-label") ?? button.textContent;

// Each top-level row of the conversation as its type and its text.
export const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll('[aria-label="Conversation"] > div > ol > li')].map(
    (row) => `${row.getAttribute("data-type")}: ${textsOf(row)}`,
  );

// The label of each row inside the open steps rows.
export const stepsOf = (element: DomElement) =>
  [...element.querySelectorAll('[data-type="pico/conversation-ui/steps"] ol > li button')].map(
    nameOf,
  );

// Each block of the open thinking and tool rows as its label and its text.
export const blocksOf = (element: DomElement) =>
  [
    ...element.querySelectorAll(
      '[aria-label="Thought"], [aria-label="Input"], [aria-label="Result"], [aria-label="Output"]',
    ),
  ].map((block) => `${block.getAttribute("aria-label")}: ${block.textContent}`);

export const press = (element: DomElement, selector: string) => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  (target as unknown as { click: () => void }).click();
};

export const clickText = (element: DomElement, text: string) => {
  const button = [...element.querySelectorAll("button")].find((each) => nameOf(each) === text);
  if (button === undefined) throw new Error(`no button says ${text}`);
  (button as unknown as { click: () => void }).click();
};

// The argument each tool button of the open steps shows beside the tool's name.
export const argumentsOf = (element: DomElement) =>
  [...element.querySelectorAll('button[data-kind="tool"]')].map(
    (button) => button.querySelector("b + span")?.textContent ?? "",
  );

// What the browser tells the conversation about the user's view, which happy-dom has no layout for: whether the
// window is in front, whether the content is scrolled to its end, and whether a page or tab hides it.
export const view = (element: DomElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const state = { front: true, atEnd: true, hidden: false, visible: true };
      const proto = dom.HTMLElement.prototype as unknown as Record<string, unknown>;
      const before = {
        rect: proto["getBoundingClientRect"],
        visible: proto["checkVisibility"],
        focus: Object.getOwnPropertyDescriptor(dom.document, "hasFocus"),
      };
      // The scroller ends at 100; its column, which the elements are redrawn under, ends there at the end.
      proto["getBoundingClientRect"] = function (this: DomElement) {
        const scroller = this.getAttribute("aria-label") === "Conversation";
        return { bottom: scroller || state.atEnd ? 100 : 500 } as DOMRect;
      };
      proto["checkVisibility"] = () => !state.hidden;
      Object.defineProperty(dom.document, "hasFocus", {
        value: () => state.front,
        configurable: true,
      });
      Object.defineProperty(dom.document, "visibilityState", {
        get: () => (state.visible ? "visible" : "hidden"),
        configurable: true,
      });
      return { state, before };
    }),
    ({ before }) =>
      Effect.sync(() => {
        const proto = dom.HTMLElement.prototype as unknown as Record<string, unknown>;
        proto["getBoundingClientRect"] = before.rect;
        proto["checkVisibility"] = before.visible;
        Reflect.deleteProperty(dom.document, "hasFocus");
        Reflect.deleteProperty(dom.document, "visibilityState");
      }),
  ).pipe(
    Effect.map(({ state }) => ({
      // The window comes to the front, or goes behind another.
      front: (front: boolean) =>
        Effect.sync(() => {
          state.front = front;
          dom.dispatchEvent(new dom.Event(front ? "focus" : "blur"));
        }).pipe(Effect.andThen(idle)),
      // The window is hidden, as when it is minimized, or shown again.
      show: (visible: boolean) =>
        Effect.sync(() => {
          state.visible = visible;
          dom.document.dispatchEvent(new dom.Event("visibilitychange"));
        }).pipe(Effect.andThen(idle)),
      // The user scrolls to the end, or away from it.
      scrollTo: (end: boolean) =>
        Effect.sync(() => {
          state.atEnd = end;
          element
            .querySelector('[aria-label="Conversation"]')
            ?.dispatchEvent(new dom.Event("scroll"));
        }).pipe(Effect.andThen(idle)),
      // A page covers the conversation, or a tab shows it again: only an attribute of an ancestor changes.
      hide: (hidden: boolean) =>
        Effect.sync(() => {
          state.hidden = hidden;
          element.setAttribute("class", hidden ? "covered" : "");
        }).pipe(Effect.andThen(idle)),
    })),
  );
