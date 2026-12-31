// Shows pico/history-ui's History page from its ./ui module in a happy-dom element, over a Daemon double that
// stands for a pico with the sessions, titles, states and workspaces the test sets, messages it can search,
// and a connection it cuts.
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as EffectSchema from "effect/Schema";
import { HistoryPage } from "@usepico/history-ui/api";
import historyUi from "@usepico/history-ui/ui";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts, memoryTabs, noEntries } from "@usepico/ui/testing";
import type { Window } from "happy-dom";

const offline: DaemonFailed = { _tag: "Offline", reason: "pico/server is not running" };

const zone = "America/Vancouver";

// A local time in the zone of the tests.
export const at = (
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
  timeZone = zone,
) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year, month, day, hour, minute },
      { timeZone, adjustForTimeZone: true },
    ),
  );

// The ULID of the nth session of a test, with the time in its first ten characters.
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const session = (n: number, created = 1_700_000_000_000) => {
  let time = created;
  let head = "";
  for (let place = 0; place < 10; place++) {
    head = alphabet[time % 32] + head;
    time = Math.floor(time / 32);
  }
  return `${head}0000000000${String(n).padStart(6, "0")}`;
};

export const workspaceId = (n: number) => `01KDVDNA006WS0A7AS7VS1T4${String(n).padStart(2, "0")}`;

export interface Hit {
  readonly session: string;
  readonly seq: number;
  readonly snippet: string;
  readonly matches: ReadonlyArray<readonly [number, number]>;
}

interface State {
  readonly session: string;
  readonly archived: boolean;
  readonly lastMessage: number | null;
}

interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

interface Reader {
  readonly queue: Queue.Queue<unknown, DaemonFailed>;
}

export const picoDouble = () => {
  const channels = new Map<string, { current: unknown; readers: Set<Reader> }>();
  const channel = (key: string) => {
    const found = channels.get(key) ?? { current: undefined, readers: new Set<Reader>() };
    channels.set(key, found);
    return found;
  };
  const missing = new Set<string>();
  // How many more subscriptions to each action fail at once with a failure that does not say the action is off.
  const failing = new Map<string, number>();
  const state = {
    connected: true,
    // The messages the search finds, one hit for each session, best first.
    hits: new Array<Hit>(),
    // The hits for a query, when they depend on it; else hits.
    hitsFor: undefined as undefined | ((query: string) => ReadonlyArray<Hit>),
    searches: new Array<Record<string, unknown>>(),
    // Resolves each search answer; a test holds one back by replacing it.
    searchGate: (_input: Record<string, unknown>): Effect.Effect<void, DaemonFailed> => Effect.void,
    archives: new Array<{ session: string; archived: boolean }>(),
    archiveGate: (_session: string): Effect.Effect<void, DaemonFailed> => Effect.void,
    archiveAnswer: { _tag: "Archived", seq: 1 } as { _tag: string; seq?: number },
    opened: new Array<{ feature: string; props: unknown; where: string; at?: unknown }>(),
    probes: 0,
  };
  const keyOf = (action: string, input: unknown) => `${action} ${JSON.stringify(input)}`;
  const daemon = Layer.succeed(
    Daemon,
    Daemon.of({
      call: ((action: { readonly name: string }, input: Record<string, unknown>) =>
        Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
          if (!state.connected) return Effect.fail(offline);
          switch (action.name) {
            case "pico/transcript/head":
              state.probes += 1;
              return Effect.succeed(0);
            case "pico/history/search": {
              state.searches.push(input);
              const inside = input["sessions"] as ReadonlyArray<string> | undefined;
              const limit = input["limit"] as number;
              const offset = (input["offset"] as number | undefined) ?? 0;
              if (limit > 50) return Effect.die("limit is at most 50");
              const found = (state.hitsFor?.(input["query"] as string) ?? state.hits).filter(
                ({ session: id }) => inside === undefined || inside.includes(id),
              );
              return Effect.as(state.searchGate(input), {
                hits: found.slice(offset, offset + limit),
                more: offset + limit < found.length,
                total: found.length,
                text: "",
              });
            }
            case "pico/loop/archive": {
              const asked = {
                session: input["session"] as string,
                archived: input["archived"] as boolean,
              };
              state.archives.push(asked);
              return Effect.as(state.archiveGate(asked.session), state.archiveAnswer);
            }
            default:
              return Effect.die(`the double answers no ${action.name}`);
          }
        })) as never,
      subscribe: ((action: { readonly name: string }, input: unknown) =>
        Stream.unwrap(
          Effect.gen(function* () {
            if (missing.has(action.name))
              return Stream.fail<DaemonFailed>({
                _tag: "Failed",
                message: `no action ${action.name}`,
                invalid: true,
              });
            const left = failing.get(action.name) ?? 0;
            if (left > 0) {
              failing.set(action.name, left - 1);
              return Stream.fail<DaemonFailed>({ _tag: "Failed", message: "the list failed" });
            }
            const { current, readers } = channel(keyOf(action.name, input));
            const reader: Reader = { queue: yield* Queue.unbounded<unknown, DaemonFailed>() };
            yield* Effect.acquireRelease(
              Effect.sync(() => void readers.add(reader)),
              () => Effect.sync(() => void readers.delete(reader)),
            );
            if (current !== undefined && state.connected) yield* Queue.offer(reader.queue, current);
            return Stream.fromQueue(reader.queue);
          }),
        )) as never,
    }),
  );
  const push = (action: string, input: unknown, value: unknown) =>
    Effect.suspend(() => {
      const found = channel(keyOf(action, input));
      found.current = value;
      if (!state.connected) return Effect.void;
      return Effect.forEach(found.readers, (reader) => Queue.offer(reader.queue, value), {
        discard: true,
      });
    });
  const services = Layer.mergeAll(
    Query.layer(),
    daemon,
    Layout.toLayer((args) =>
      Effect.sync(
        () =>
          void state.opened.push({
            feature: args.feature,
            props: args.props,
            where: args.where,
            ...("at" in args && args.at !== undefined ? { at: args.at } : {}),
          }),
      ),
    ),
    Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    noEntries,
    memoryDrafts(),
    memoryTabs(Stream.never),
  );
  const states = (list: ReadonlyArray<State>) => push("pico/loop/states", {}, list);
  return {
    state,
    // The action does not exist, as when its plugin is off.
    without: (action: string) => void missing.add(action),
    // The next `times` subscriptions to the action fail, and so does the one running now when `cut` is set.
    fails: (action: string, times: number, cut = false) =>
      Effect.gen(function* () {
        failing.set(action, times);
        if (!cut) return;
        for (const [key, { readers }] of channels)
          if (key.startsWith(`${action} `))
            for (const reader of readers)
              yield* Queue.fail(reader.queue, { _tag: "Failed", message: "the list failed" });
      }),
    sessions: (ids: ReadonlyArray<string>) =>
      push(
        "pico/transcript/sessions",
        {},
        ids.map((id) => ({ id, cwd: "/tmp/w" })),
      ),
    children: (pairs: ReadonlyArray<{ parent: string; child: string }>) =>
      push("pico/sessions/children", {}, pairs),
    states,
    titles: (list: ReadonlyArray<{ session: string; title: string | null }>) =>
      push("pico/titles/list", {}, list),
    workspaces: (list: ReadonlyArray<Workspace>) =>
      Effect.all([
        push(
          "pico/workspaces/watch",
          { archived: false },
          list.filter(({ archived }) => !archived),
        ),
        push(
          "pico/workspaces/watch",
          { archived: true },
          list.filter(({ archived }) => archived),
        ),
      ]),
    membership: (workspace: string, ids: ReadonlyArray<string>) =>
      push("pico/workspaces/sessions", { workspace }, ids),
    // A whole pico with these sessions, each as [id, title, last message or null, archived, workspace id or null].
    seed: (
      rows: ReadonlyArray<readonly [string, string | null, number | null, boolean, string | null]>,
      spaces: ReadonlyArray<Workspace> = [],
    ) =>
      Effect.gen(function* () {
        yield* push(
          "pico/transcript/sessions",
          {},
          rows.map(([id]) => ({ id, cwd: "/tmp/w" })),
        );
        yield* states(
          rows.map(([session, , lastMessage, archived]) => ({ session, archived, lastMessage })),
        );
        yield* push(
          "pico/titles/list",
          {},
          rows.map(([session, title]) => ({ session, title })),
        );
        yield* push("pico/sessions/children", {}, []);
        yield* Effect.all([
          push(
            "pico/workspaces/watch",
            { archived: false },
            spaces.filter(({ archived }) => !archived),
          ),
          push(
            "pico/workspaces/watch",
            { archived: true },
            spaces.filter(({ archived }) => archived),
          ),
        ]);
        for (const { id } of spaces)
          yield* push(
            "pico/workspaces/sessions",
            { workspace: id },
            rows.filter(([, , , , workspace]) => workspace === id).map(([session]) => session),
          );
      }),
    services,
    layer: historyUi.features.pipe(Layer.provide(services)),
  };
};

export type Pico = ReturnType<typeof picoDouble>;

// An answer to hold back until the test lets it go.
export const held = Effect.gen(function* () {
  const gate = yield* Deferred.make<void>();
  return { wait: Deferred.await(gate), release: Deferred.succeed(gate, undefined) };
});

const dom = globalThis as unknown as Window;

let mounted = 0;

// Lets the page's fibers run, and the test clock move 5 ms, until check holds, or a hundred times.
export const settled = (check: () => boolean = () => false, times = 100) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times }),
  );

export const wait = (duration: Duration.Input) =>
  Effect.andThen(
    TestClock.adjust(duration),
    settled(() => false, 5),
  );

export const show = (pico: Pico) =>
  Effect.gen(function* () {
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(pico.layer)) as Context.Context<never>;
    const Root = Html.component({
      name: "Root",
      props: EffectSchema.Struct({}),
      model: EffectSchema.Struct({}),
      message: EffectSchema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        (HistoryPage.render as (h: unknown, options: unknown) => never)(h, {
          key: "feature",
          props: {},
          fallback: () => h.p("Loading the Feature"),
        }),
    });
    yield* BrowserHost.mountEffect(Root, {}, element as never, {
      head: false,
      key: `history-${(mounted += 1)}`,
    }).pipe(Effect.provideContext(context));
    yield* settled();
    const all = (selector: string) =>
      [...element.querySelectorAll(selector)] as unknown as Array<HTMLElement>;
    const page = {
      element,
      text: () => element.textContent ?? "",
      all,
      one: (selector: string) => all(selector)[0],
      texts: (selector: string) => all(selector).map(({ textContent }) => textContent ?? ""),
      // The headings of the day groups, each with the titles of its rows.
      days: () =>
        all("section[aria-label] section[aria-label]").map((group) => ({
          day: group.getAttribute("aria-label") ?? "",
          rows: [...group.querySelectorAll("li")].map((row) => ({
            title: row.querySelector("[data-open] span")?.textContent ?? "",
            line: row.innerHTML
              .replaceAll(/<[^>]*>/gu, " ")
              .replaceAll(/\s+/gu, " ")
              .trim(),
          })),
        })),
      titles: () =>
        all("li[data-session] [data-open] span:first-child").map((each) => each.textContent ?? ""),
      alerts: () => all('[role="alert"]').map(({ textContent }) => textContent ?? ""),
      button: (label: string) =>
        all("button").find((each) => (each.textContent ?? "").trim() === label),
      rowOf: (title: string) =>
        all("li[data-session]").find(
          (each) => each.querySelector("[data-open] span")?.textContent === title,
        ),
      click: (target: HTMLElement | null | undefined, keys: Record<string, boolean> = {}) =>
        Effect.suspend(() => {
          if (target == null) return Effect.die("nothing to click");
          target.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, ...keys }) as never);
          return settled();
        }),
      type: (target: HTMLElement | null | undefined, value: string) =>
        Effect.suspend(() => {
          if (target == null) return Effect.die("nothing to type in");
          (target as unknown as HTMLInputElement).value = value;
          target.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
          return settled();
        }),
      pick: (target: HTMLElement | null | undefined, value: string) =>
        Effect.suspend(() => {
          if (target == null) return Effect.die("nothing to pick from");
          (target as unknown as HTMLSelectElement).value = value;
          target.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
          return settled();
        }),
    };
    return page;
  });
