// Shows pico/workspaces-ui's session tree from its ./ui module in a happy-dom element, over a Daemon
// double whose streams the test feeds, and a Layout that records each open.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { MentionSource, type Where } from "@usepico/mentions-ui/api";
import { type Asker, PaletteSource } from "@usepico/palette-ui/api";
import { SessionId } from "@usepico/transcript/api";
import {
  Daemon,
  type DaemonFailed,
  Drafts,
  Entries,
  EntriesFailed,
  FolderDialog,
  Layout,
  type ShownTab,
  type ShownTabs,
  type UiHook,
  UiPlugin,
} from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import { SessionTree, sessionMentionsType } from "@usepico/workspaces-ui/api";
import type { Mark } from "@usepico/unread/api";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement, Window } from "happy-dom";

type Pair = { readonly parent: SessionId; readonly child: SessionId };
type Listed = { readonly session: SessionId; readonly title: string | null };

type Marked = { readonly session: SessionId; readonly mark: Mark; readonly readThrough: number };
type State = {
  readonly session: SessionId;
  readonly running: boolean;
  readonly paused?: boolean;
  readonly needsUser: boolean;
  readonly archived?: boolean;
  readonly lastMessage?: number | null;
};

type Opened = Parameters<typeof Layout.make>[0];
export const sessionId = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);

const decodeProps = Schema.decodeUnknownSync(Schema.Struct({ session: SessionId }));

// The session of an opened conversation, by its props.
export const sessionIn = (props: unknown) => decodeProps(props).session;

// A session as pico/titles/list lists it, named by the last character of its id.
export const titled = (session: SessionId) => ({ session, title: `Title ${session.at(-1)}` });

export const workspace = (n: number, name: string, archived = false) =>
  Schema.decodeSync(Workspace)({
    id: `01KDVDNA006WS0A7AS7VS1W0W${n}`,
    name,
    projects: [`/tmp/${name}`],
    archived,
  });

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    SessionTree.render(h, { key: "tree", props: {}, fallback: () => h.p("Loading the Feature") }),
});

// Two trees in one page, as in a sidebar and a tab.
export const Both = Html.component({
  name: "Both",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      SessionTree.render(h, { key: "sidebar", props: {}, fallback: () => h.p("") }),
      SessionTree.render(h, { key: "tab", props: {}, fallback: () => h.p("") }),
    ),
});

// A device whose saved query lists outlive a double: provide one to several to start a window again.
export const Device = Context.Reference<KeyValueStore.KeyValueStore | undefined>(
  "pico/workspaces-ui/test/Device",
  { defaultValue: () => undefined },
);

// The UI plugins whose hook handlers the window has loaded, by plugin name.
export const Plugins = Context.Reference<
  ReadonlyArray<{
    readonly api: { readonly name: string };
    readonly hooks: ReadonlyArray<UiHook.Handler>;
  }>
>("pico/workspaces-ui/test/Plugins", { defaultValue: () => [] });

// The tabs the window's plugins list, which the pages hook's entries are shown with.
export const Titled = Context.Reference<ReadonlyArray<ShownTab & { readonly title: string }>>(
  "pico/workspaces-ui/test/Titled",
  { defaultValue: () => [] },
);

// Every value the device keeps, by key.
export const stored = (device: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const keys = yield* device.keys;
    return Object.fromEntries(
      yield* Effect.forEach(keys, (key) =>
        Effect.map(device.get(key), (value) => [key, value ?? ""] as const),
      ),
    );
  });

export const newDevice = Effect.map(Layer.build(KeyValueStore.layerMemory), (context) =>
  Context.get(context, KeyValueStore.KeyValueStore),
);

export const daemonDoubleWith = (dialog: FolderDialog | null) =>
  Effect.gen(function* () {
    const device = yield* Device;
    const plugins = yield* Plugins;
    const listedTabs = yield* Titled;
    const reloads = yield* SubscriptionRef.make(0);
    const open = yield* SubscriptionRef.make<ReadonlyArray<Workspace>>([]);
    const archived = yield* SubscriptionRef.make<ReadonlyArray<Workspace>>([]);
    const members = new Map<string, SubscriptionRef.SubscriptionRef<ReadonlyArray<SessionId>>>();
    const children = yield* SubscriptionRef.make<ReadonlyArray<Pair>>([]);
    let childrenFailure: DaemonFailed | null = null;
    let quiet = false;
    const titles = yield* SubscriptionRef.make<ReadonlyArray<Listed>>([]);
    const titlesFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
    const sessions = yield* SubscriptionRef.make<ReadonlyArray<SessionId>>([]);
    const unread = yield* SubscriptionRef.make<ReadonlyArray<Marked>>([]);
    const unreadFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
    const unreadHeld = yield* SubscriptionRef.make(false);
    const pins = yield* SubscriptionRef.make<ReadonlyArray<SessionId>>([]);
    const pinsFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
    const pinsHeld = yield* SubscriptionRef.make(false);
    const states = yield* SubscriptionRef.make<ReadonlyArray<State>>([]);
    const statesFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
    const statesHeld = yield* SubscriptionRef.make(false);
    const answers = new Map<
      string,
      (input: Record<string, unknown>) => Effect.Effect<unknown, DaemonFailed>
    >();
    const called: Array<{ readonly name: string; readonly input: Record<string, unknown> }> = [];
    // Pins and unpins as pico/pins does them: a pin keeps its place, an unpin and a pin again goes last.
    answers.set("pico/pins/pin", ({ session, pinned }) =>
      SubscriptionRef.update(pins, (list) => {
        const id = session as SessionId;
        const without = list.filter((each) => each !== id);
        return pinned ? (list.includes(id) ? list : [...list, id]) : without;
      }).pipe(Effect.as({ _tag: "Changed" })),
    );
    // Every workspace the double was given, and the first workspace each session was put in: pico answers for
    // a session with the workspace it opened in, also when that is archived or gone from the lists.
    const known = new Map<string, Workspace>();
    const openedIn = new Map<string, string>();
    answers.set("pico/workspaces/of", ({ session }) =>
      Effect.sync(() => known.get(openedIn.get(String(session)) ?? "") ?? null),
    );
    // pico has a session when the list of its sessions, its titles or a workspace it opened in has it.
    answers.set("pico/transcript/session", ({ session }) =>
      Effect.gen(function* () {
        const has =
          (yield* SubscriptionRef.get(sessions)).some((id) => id === session) ||
          (yield* SubscriptionRef.get(titles)).some((each) => each.session === session) ||
          openedIn.has(String(session));
        return has ? { id: session, cwd: "/work" } : null;
      }),
    );
    answers.set("pico/sessions/parent", ({ session }) =>
      Effect.map(
        SubscriptionRef.get(children),
        (pairs) => pairs.find(({ child }) => child === session)?.parent ?? null,
      ),
    );
    const sessionsHeld = yield* SubscriptionRef.make(false);
    const workspacesHeld = yield* SubscriptionRef.make(false);
    const closedAnswer = yield* SubscriptionRef.make<"listed" | "held" | "failed">("listed");
    const workspacesFailure = yield* SubscriptionRef.make<DaemonFailed | null>(null);
    const subscribed: Array<string> = [];
    const opened: Array<Opened> = [];
    const shown = yield* SubscriptionRef.make<ShownTabs>({
      near: [],
      others: [],
      panel: [],
      sidebar: null,
    });
    const drafts = yield* Layer.build(memoryDrafts());
    // The sessions pico said were deleted.
    const deleted = yield* SubscriptionRef.make<ReadonlySet<SessionId>>(new Set());
    const entries = Entries.of({
      of: (session) =>
        SubscriptionRef.changes(deleted).pipe(
          Stream.filter((ids) => ids.has(session)),
          Stream.take(1),
          Stream.flatMap(() => Stream.fail(EntriesFailed.Deleted())),
        ),
      latest: () => Stream.never,
      load: () => Stream.never,
    });
    const outer = yield* Effect.context();
    const membersOf = (id: string) => {
      const found = members.get(id);
      if (found !== undefined) return found;
      const made = Effect.runSyncWith(outer)(SubscriptionRef.make<ReadonlyArray<SessionId>>([]));
      members.set(id, made);
      return made;
    };
    const changes = (
      name: string,
      input: Record<string, unknown>,
    ): Stream.Stream<unknown, DaemonFailed> => {
      switch (name) {
        case "pico/workspaces/watch":
          if (input["archived"] === true)
            return SubscriptionRef.changes(closedAnswer).pipe(
              Stream.switchMap((answer) =>
                answer === "held"
                  ? Stream.never
                  : answer === "failed"
                    ? Stream.fail({ _tag: "Failed", message: "pico is busy" } as DaemonFailed)
                    : SubscriptionRef.changes(archived),
              ),
            );
          return SubscriptionRef.changes(workspacesHeld).pipe(
            Stream.switchMap((held) =>
              held ? Stream.never : SubscriptionRef.changes(workspacesFailure),
            ),
            Stream.switchMap((failure) =>
              failure === null ? SubscriptionRef.changes(open) : Stream.fail(failure),
            ),
          );
        case "pico/workspaces/sessions":
          return SubscriptionRef.changes(membersOf(String(input["workspace"])));
        case "pico/sessions/children":
          return childrenFailure === null
            ? SubscriptionRef.changes(children)
            : Stream.fail(childrenFailure);
        case "pico/titles/list":
          return SubscriptionRef.changes(titlesFailure).pipe(
            Stream.switchMap((failure) =>
              failure === null ? SubscriptionRef.changes(titles) : Stream.fail(failure),
            ),
          );
        case "pico/unread/list":
          return SubscriptionRef.changes(unreadHeld).pipe(
            Stream.switchMap((held) =>
              held ? Stream.never : SubscriptionRef.changes(unreadFailure),
            ),
            Stream.switchMap((failure) =>
              failure === null ? SubscriptionRef.changes(unread) : Stream.fail(failure),
            ),
          );
        case "pico/pins/list":
          return SubscriptionRef.changes(pinsHeld).pipe(
            Stream.switchMap((held) =>
              held ? Stream.never : SubscriptionRef.changes(pinsFailure),
            ),
            Stream.switchMap((failure) =>
              failure === null ? SubscriptionRef.changes(pins) : Stream.fail(failure),
            ),
          );
        case "pico/loop/states":
          return SubscriptionRef.changes(statesHeld).pipe(
            Stream.switchMap((held) =>
              held ? Stream.never : SubscriptionRef.changes(statesFailure),
            ),
            Stream.switchMap((failure) =>
              failure === null
                ? SubscriptionRef.changes(states).pipe(
                    Stream.map((rows) =>
                      rows.map((row) => ({
                        archived: false,
                        end: null,
                        lastMessage: null,
                        ...row,
                      })),
                    ),
                  )
                : Stream.fail(failure),
            ),
          );
        case "pico/transcript/sessions":
          return SubscriptionRef.changes(sessionsHeld).pipe(
            Stream.switchMap((held) => (held ? Stream.never : SubscriptionRef.changes(sessions))),
            Stream.map((ids) => ids.map((id) => ({ id, cwd: "/work" }))),
          );
        default:
          return Stream.die(`the double answers no ${name}`);
      }
    };
    const daemon = Layer.succeed(
      Daemon,
      Daemon.of({
        call: ((action: { readonly name: string }, input: Record<string, unknown>) =>
          Effect.suspend(() => {
            called.push({ name: action.name, input });
            const answer = answers.get(action.name);
            return answer === undefined
              ? Effect.die(`the double answers no call of ${action.name}`)
              : answer(input);
          })) as never,
        subscribe: ((action: { readonly name: string }, input: Record<string, unknown>) =>
          Stream.suspend(() => {
            subscribed.push(action.name);
            return quiet ? Stream.never : changes(action.name, input);
          })) as never,
      }),
    );
    const layout = Layout.toLayer((args) => Effect.sync(() => void opened.push(args)));
    const services = Layer.mergeAll(
      device === undefined
        ? Query.layer()
        : Query.layer().pipe(
            Layer.provide(
              QueryPersistence.layerKvs({ prefix: "pico/workspaces-ui", maxAge: "1 day" }).pipe(
                Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, device)),
              ),
            ),
          ),
      daemon,
      layout,
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.map(SubscriptionRef.changes(reloads), () => ({
          handlers: plugins.flatMap(({ api, hooks }) =>
            hooks.map((handler) => ({ ...handler, plugin: api.name })),
          ),
          commands: [],
          sidebars: [],
          tabs: listedTabs,
        })),
        openers: Stream.never,
      }),
      Layer.succeed(Entries, entries),
      Layer.succeed(FolderDialog, dialog),
      Layer.succeedContext(drafts),
      memoryCopies(),
      memoryTabs(SubscriptionRef.changes(shown)),
    );
    const context = yield* Layer.build(services);
    const featureContext = yield* Layer.build(
      workspacesUi.features.pipe(Layer.provide(Layer.succeedContext(context))),
    );
    return {
      set: {
        workspaces: (list: ReadonlyArray<Workspace>) =>
          Effect.andThen(
            Effect.sync(() => list.forEach((each) => known.set(each.id, each))).pipe(
              Effect.andThen(
                SubscriptionRef.set(
                  open,
                  list.filter((each) => !each.archived),
                ),
              ),
            ),
            SubscriptionRef.set(
              archived,
              list.filter((each) => each.archived),
            ),
          ),
        members: (id: string, ids: ReadonlyArray<SessionId>) =>
          Effect.sync(() =>
            ids.forEach((each) => openedIn.set(each, openedIn.get(each) ?? id)),
          ).pipe(Effect.andThen(SubscriptionRef.set(membersOf(id), ids))),
        children: (pairs: ReadonlyArray<Pair>) => SubscriptionRef.set(children, pairs),
        // What each new subscription to pico/sessions/children fails with, or null while it does not. One that is
        // under way is not touched.
        childrenFailure: (failure: DaemonFailed | null) =>
          Effect.sync(() => void (childrenFailure = failure)),
        // Whether every subscription made from now on stays silent, as to a pico that is not reachable.
        quiet: (on: boolean) => Effect.sync(() => void (quiet = on)),
        titles: (list: ReadonlyArray<Listed>) => SubscriptionRef.set(titles, list),
        // What the subscription to pico/titles/list fails with, or null while it does not.
        titlesFailure: (failure: DaemonFailed | null) =>
          SubscriptionRef.set(titlesFailure, failure),
        // The sessions pico/transcript/sessions lists, which the tree falls back on while titlesFailure is set.
        sessions: (ids: ReadonlyArray<SessionId>) => SubscriptionRef.set(sessions, ids),
        // Whether pico/transcript/sessions holds its first list back, as a connection that is not up yet does.
        // pico/workspaces/watch sends no list while held, and fails while failure is set, after the lists it sent.
        holdWorkspaces: (held: boolean) => SubscriptionRef.set(workspacesHeld, held),
        // What each new subscription to pico/workspaces/watch of the archived workspaces does: send the list, send
        // nothing, or fail.
        closedWorkspaces: (answer: "listed" | "held" | "failed") =>
          SubscriptionRef.set(closedAnswer, answer),
        workspacesFailure: (failure: DaemonFailed | null) =>
          SubscriptionRef.set(workspacesFailure, failure),
        holdSessions: (held: boolean) => SubscriptionRef.set(sessionsHeld, held),
        // A new connection to a daemon whose titles are now present or missing: pico/transcript/sessions lists
        // anew, as it does at each connection.
        reconnect: (ids: ReadonlyArray<SessionId>) => SubscriptionRef.set(sessions, ids),
        // A change of the UI plugins that leaves their handlers and tabs as they were.
        reloaded: () => SubscriptionRef.update(reloads, (n) => n + 1),
        tabs: (
          near: ReadonlyArray<ShownTab>,
          others: ReadonlyArray<ShownTab> = [],
          panel: ReadonlyArray<ShownTab> = near,
        ) => SubscriptionRef.set(shown, { near, others, panel, sidebar: null }),
        deleted: (ids: ReadonlyArray<SessionId>) => SubscriptionRef.set(deleted, new Set(ids)),
        // The rows pico/unread/list streams, and what its subscription fails with, or null while it does not.
        unread: (rows: ReadonlyArray<Marked>) => SubscriptionRef.set(unread, rows),
        unreadFailure: (failure: DaemonFailed | null) =>
          SubscriptionRef.set(unreadFailure, failure),
        // Whether pico/unread/list sends nothing, as one that has not answered yet.
        holdUnread: (held: boolean) => SubscriptionRef.set(unreadHeld, held),
        // The pins pico/pins/list streams, and what its subscription fails with, or null while it does not.
        pins: (list: ReadonlyArray<SessionId>) => SubscriptionRef.set(pins, list),
        pinsFailure: (failure: DaemonFailed | null) => SubscriptionRef.set(pinsFailure, failure),
        // Whether pico/pins/list sends nothing, as one that has not answered yet.
        holdPins: (held: boolean) => SubscriptionRef.set(pinsHeld, held),
        // The states pico/loop/states streams, and what its subscription fails with, or null while it does not.
        states: (rows: ReadonlyArray<State>) => SubscriptionRef.set(states, rows),
        statesFailure: (failure: DaemonFailed | null) =>
          SubscriptionRef.set(statesFailure, failure),
        // Whether pico/loop/states sends nothing to a new subscription, as one to a pico that is not reachable.
        holdStates: (held: boolean) => SubscriptionRef.set(statesHeld, held),
      },
      // Answers each call of the action with what answer makes of its input; any other call is a defect.
      answer: (
        name: string,
        answer: (input: Record<string, unknown>) => Effect.Effect<unknown, DaemonFailed>,
      ) => void answers.set(name, answer),
      // The calls the tree made, in order.
      called,
      // The name of each action the tree subscribed to, in order.
      subscribed,
      opened,
      drafts: Context.get(drafts, Drafts),
      // The openers the plugin offers now.
      openers: workspacesUi.openers.pipe(Stream.provideContext(context)),
      // The command that opens a new session, over the same services as the tree.
      newSession: Effect.provideContext(
        workspacesUi.commands[0]?.run ?? Effect.die("no command"),
        context,
      ).pipe(
        Effect.flatMap((opened) =>
          opened === null ? Effect.die("no tab") : Effect.succeed(opened),
        ),
      ),
      // The tabs of the chat preset, over the same services as the tree, to run in a scope.
      chat: Effect.provideContext(
        workspacesUi.presets[0]?.tabs ?? Effect.die("no preset"),
        context,
      ),
      layer: workspacesUi.features.pipe(Layer.provide(services)),
      // What a source of the search box sends to a query, as far as it has when the effect that reads it ends.
      searchStream: (type: string, query: string) =>
        Option.getOrThrow(Context.getOption(featureContext, PaletteSource(type))).search(query),
      // What a source of the search box answers first to a query, for the Panel that asked when one did.
      searched: (type: string, query: string, asker?: Asker) =>
        Stream.runHead(
          Option.getOrThrow(Context.getOption(featureContext, PaletteSource(type))).search(
            query,
            asker,
          ),
        ).pipe(Effect.map(Option.getOrUndefined)),
      // What the @ list asks of the Sessions group, for the session the message field belongs to.
      mentioned: (query: string, where: Where) =>
        Stream.runHead(
          Option.getOrThrow(
            Context.getOption(featureContext, MentionSource(sessionMentionsType)),
          ).search(query, where),
        ).pipe(Effect.map(Option.getOrUndefined)),
    };
  });

export const daemonDouble = daemonDoubleWith(null);

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Shows the tree in a new element of the document.
export const show = (built: Layer.Layer<never>, root: typeof Root | typeof Both = Root) =>
  Effect.gen(function* () {
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(built)) as Context.Context<SessionTree>;
    yield* BrowserHost.mountEffect(root, {}, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    return element;
  });

// Lets the window's fibers run, and the test clock move 5 ms, until check holds, or times times.
export const settled = (check: () => boolean, times = 1_000) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times }),
  );

type Outline = ReadonlyArray<string | Outline>;

// Each list item as its button's text, followed by the outline of the items nested in it.
const itemsOf = (list: DomElement | null): Outline =>
  list === null
    ? []
    : [...list.children].flatMap((item) => {
        const label = item.querySelector(":scope > div > button")?.textContent ?? "";
        const nested = item.querySelector(":scope > ul");
        return nested === null ? [label] : [label, itemsOf(nested)];
      });

// Each group of the tree as its heading and its sessions.
export const treeOf = (element: DomElement): Outline =>
  [...element.querySelectorAll("nav > div > section")].map((group) => [
    group.querySelector("h2")?.textContent ?? "",
    ...itemsOf(group.querySelector(":scope > ul")),
  ]);

// Every session label the tree shows from now on, recorded at each change of the element.
export const labelsSeen = (element: DomElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const seen = new Set<string>();
      const record = () => {
        for (const button of element.querySelectorAll("nav li > div > button"))
          seen.add(button.textContent);
      };
      const observer = new dom.MutationObserver(record);
      observer.observe(element as never, { subtree: true, childList: true, characterData: true });
      record();
      return { seen, observer };
    }),
    ({ observer }) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.map(({ seen }) => seen));

export const click = (element: DomElement, selector: string) => {
  const button = element.querySelector(selector);
  if (button === null) throw new Error(`nothing matches ${selector}`);
  (button as unknown as { click: () => void }).click();
};

// Sends the event with its modifier keys, and answers whether a handler took it from the browser.
export const send = (
  element: DomElement,
  selector: string,
  type: "click" | "keydown",
  init: { readonly key?: string; readonly ctrlKey?: boolean; readonly metaKey?: boolean },
) => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  const Event = type === "click" ? dom.MouseEvent : dom.KeyboardEvent;
  const event = new Event(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented ? "taken" : "left to the browser";
};

export const platform = (name: string) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Object.defineProperty(navigator, "platform", { value: name, configurable: true }),
    ),
    () => Effect.sync(() => Reflect.deleteProperty(navigator, "platform")),
  );

// Each session row's text, as a screen reader gets it from the button, and the mark it draws.
export const marksOf = (element: DomElement) =>
  [...element.querySelectorAll("nav li > div > button")].map((button) => ({
    name: button.textContent,
    mark: button.getAttribute("data-mark"),
    drawn: button.closest("li")?.querySelector('[data-own] [aria-hidden="true"] > span') != null,
  }));

// A right click on the element, which opens the menu of the row or the heading under it.
export const rightClick = (element: DomElement, selector: string) => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  const event = new dom.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 20,
    clientY: 20,
    button: 2,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented ? "taken" : "left to the browser";
};

export const menuLabels = (element: DomElement) =>
  [...element.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

export const pick = (element: DomElement, label: string) => {
  const item = [...element.querySelectorAll('[role="menuitem"]')].find(
    (each) => each.textContent === label,
  );
  if (item === undefined) throw new Error(`no menu item ${label}`);
  (item as unknown as { click: () => void }).click();
};
