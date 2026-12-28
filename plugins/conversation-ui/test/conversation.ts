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
import { memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";

export type DetailsInput = {
  readonly session: string;
  readonly seqs: ReadonlyArray<number>;
};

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
  images?: ReadonlyArray<Schema.Json>,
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
      ...(images !== undefined && { images }),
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
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: never) =>
      action.name === "pico/models/list"
        ? list(input)
        : (call as typeof Daemon.Service.call)(action as never, input)) as never,
    subscribe: ((action: { readonly name: string }) =>
      Stream.die(`the double answers no ${action.name}`)) as never,
  });
  return {
    daemon,
    entries,
    ...sends,
    asked,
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
  session: SessionId,
  others: ReadonlyArray<UiPlugin.Defined> = [],
  without: ReadonlyArray<{ readonly key: string }> = [],
  drafts: Layer.Layer<Drafts> = memoryDrafts(),
  dialog: FolderDialog | null = null,
) =>
  Effect.gen(function* () {
    const all = [conversationUi, composerUi, ...others];
    const opened: Array<Parameters<typeof Layout.make>[0]> = [];
    const loaded = yield* SubscriptionRef.make(contributionsOf(all));
    const services = Layer.mergeAll(
      Query.layer(),
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, double.entries),
      drafts,
      memoryTabs(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
      Layer.succeed(UiPlugin.Loaded, { changes: SubscriptionRef.changes(loaded) }),
      Layer.succeed(FolderDialog, dialog),
    );
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(services))),
    );
    // The first plugin's Features win, as the window's first by plugin name do.
    const context = contexts.reduceRight<Context.Context<Conversation>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<Conversation>,
    );
    const given = Context.makeUnsafe<Conversation>(
      new Map([...context.mapUnsafe].filter(([key]) => without.every((each) => each.key !== key))),
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { session }, element as never, { head: false }).pipe(
      Effect.provideContext(given),
    );
    return {
      element,
      opened,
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
      return child.tagName.toLowerCase() === "svg" ? [] : [textsOf(child)];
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
