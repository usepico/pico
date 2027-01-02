// Shows pico/settings-ui's Settings or Plugins Feature from its ./ui module in a happy-dom element, over a Daemon double
// that stands for a pico with settings and plugins the test declares, saves it answers as the test says, and
// a connection that starts again.
import type { DaemonApi } from "@usepico/daemon/api";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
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
import { Plugins, Settings } from "@usepico/settings-ui/api";
import settingsUi from "@usepico/settings-ui/ui";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries } from "@usepico/ui/testing";
import type { Window } from "happy-dom";

const offline: DaemonFailed = { _tag: "Offline", reason: "pico/server is not running" };

const jsonOf = (schema: Schema.Top): Schema.Json => {
  const { schema: root, definitions } = Schema.toJsonSchemaDocument(
    schema as Schema.Codec<unknown, Schema.Json>,
  );
  return { ...root, $defs: definitions } as Schema.Json;
};

export interface Setting {
  readonly owner: string;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Schema.Json;
  readonly default: Schema.Json;
  readonly value: Schema.Json;
  readonly needsRestart: boolean;
  readonly invalid: string | null;
}

export const setting = (
  owner: string,
  key: string,
  title: string,
  schema: Schema.Top,
  value: Schema.Json,
  rest: Partial<Setting> = {},
): Setting => ({
  owner,
  key: `${owner}/${key}`,
  title,
  description: `About ${title.toLowerCase()}.`,
  schema: jsonOf(schema),
  default: value,
  value,
  needsRestart: false,
  invalid: null,
  ...rest,
});

export interface Secret {
  readonly owner: string;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly isSet: boolean | null;
  readonly error: string | null;
}

export const secret = (
  owner: string,
  key: string,
  title: string,
  rest: Partial<Secret> = {},
): Secret => ({
  owner,
  key: `${owner}/${key}`,
  title,
  description: `Lets ${owner} use ${title}.`,
  isSet: false,
  error: null,
  ...rest,
});

export interface Plugin {
  readonly package: string;
  readonly name: string | null;
  readonly requires: ReadonlyArray<string> | null;
  readonly enabled: boolean;
  readonly enabledAtStart: boolean;
  readonly own: boolean;
  readonly description: string | null;
}

export const plugin = (
  name: string,
  requires: ReadonlyArray<string> = [],
  rest: Partial<Plugin> = {},
): Plugin => ({
  package: name.startsWith("pico/")
    ? `@usepico/${name.slice(5)}`
    : `@acme/${name.split("/")[1] ?? name}`,
  name,
  requires,
  enabled: true,
  enabledAtStart: true,
  own: name.startsWith("pico/"),
  description: `Does what ${name} does.`,
  ...rest,
});

type Problem = {
  readonly key: string;
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
};

const off = (
  status: { _tag: "Off"; reason: string; problem: boolean; restricted?: boolean } | undefined,
) =>
  status === undefined
    ? ({ _tag: "On" } as const)
    : { ...status, restricted: status.restricted ?? false };

export const picoDouble = (
  settings: ReadonlyArray<Setting> = [],
  plugins: ReadonlyArray<Plugin> = [],
  // Plugins of the window whose hook handlers the Settings page runs.
  others: ReadonlyArray<UiPlugin.Defined> = [],
) => {
  const state = {
    connected: true,
    // What the polls fail with while pico is connected but cannot answer them, as while it shuts down.
    failing: null as DaemonFailed | null,
    // How long the next switches call takes to answer with what pico.toml holds as it is called, as one that is
    // asked before a save and answered after it.
    slowSwitches: null as Duration.Input | null,
    settings: [...settings],
    plugins: [...plugins],
    statuses: new Map<
      string,
      { _tag: "Off"; reason: string; problem: boolean; restricted?: boolean }
    >(),
    restricted: null as (typeof DaemonApi.actions.plugins.output.Type)["restricted"],
    saves: new Array<{ set: Record<string, Schema.Json>; reset: ReadonlyArray<string> }>(),
    switchCalls: new Array<Record<string, boolean>>(),
    restarts: 0,
    calls: new Map<string, number>(),
    unreadable: null as string | null,
    secrets: [] as Array<Secret>,
    secretSaves: new Array<{ key: string; value: string | null }>(),
    // What save-secret answers: the default stores it.
    secretSaveAnswer: (): Effect.Effect<unknown, DaemonFailed> => Effect.succeed({}),
    secretsAnswer: undefined as
      | undefined
      | (() => Effect.Effect<ReadonlyArray<Secret>, DaemonFailed>),
    // How long the plugins' hook handlers take to be known to the page, so that the rows are listed first.
    controlsDelay: null as Duration.Input | null,
    // What save answers: the default saves what it is given.
    saveAnswer: (): Effect.Effect<
      { _tag: "Saved" } | { _tag: "Refused"; problems: ReadonlyArray<Problem> },
      DaemonFailed
    > => Effect.succeed({ _tag: "Saved" }),
    switchAnswer: (): Effect.Effect<
      { _tag: "Switched" } | { _tag: "Refused"; message: string },
      DaemonFailed
    > => Effect.succeed({ _tag: "Switched" }),
    // What restart answers: the default has pico go.
    restartAnswer: (): Effect.Effect<
      { _tag: "Restarting" } | { _tag: "Refused"; message: string },
      DaemonFailed
    > => Effect.succeed({ _tag: "Restarting" }),
    listAnswer: undefined as
      | undefined
      | (() => Effect.Effect<ReadonlyArray<Setting>, DaemonFailed>),
  };
  const failures = Effect.runSync(SubscriptionRef.make<ReadonlyArray<UiPlugin.LoadFailure>>([]));
  const watchers = new Map<
    Queue.Queue<Schema.Json, Cause.Done>,
    { readonly keys: ReadonlyArray<string> | null; last: Schema.Json }
  >();
  const valuesOf = (keys: ReadonlyArray<string> | null) =>
    Object.fromEntries(
      state.settings
        .filter((each) => keys === null || keys.includes(each.key))
        .map((each) => [each.key, each.value]),
    );
  // Like pico/settings watch: one item for a subscription, then one for each change of the keys it asked for.
  const tellOfSaves = Effect.forEach(
    watchers,
    ([queue, watcher]) => {
      const now = valuesOf(watcher.keys);
      if (JSON.stringify(now) === JSON.stringify(watcher.last)) return Effect.void;
      watcher.last = now;
      return Queue.offer(queue, now);
    },
    { discard: true },
  );
  const daemon = Layer.succeed(
    Daemon,
    Daemon.of({
      call: ((action: { readonly name: string }, input: Record<string, Schema.Json>) =>
        Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
          state.calls.set(action.name, (state.calls.get(action.name) ?? 0) + 1);
          if (!state.connected) return Effect.fail(offline);
          if (
            state.failing !== null &&
            (action.name === "pico/daemon/plugins" || action.name === "pico/daemon/switches")
          )
            return Effect.fail(state.failing);
          switch (action.name) {
            case "pico/daemon/plugins":
              return Effect.succeed({
                page: "0123456789ab",
                plugins: state.plugins.map((one) => ({
                  package: one.package,
                  name: one.name,
                  status: off(state.statuses.get(one.package)),
                })),
                restricted: state.restricted,
              });
            case "pico/daemon/switches": {
              const answer =
                state.unreadable === null
                  ? { _tag: "Switches", plugins: state.plugins }
                  : { _tag: "Unreadable", message: state.unreadable };
              const slow = state.slowSwitches;
              state.slowSwitches = null;
              return slow === null
                ? Effect.succeed(answer)
                : Effect.delay(Effect.succeed(answer), slow);
            }
            case "pico/daemon/switch":
              state.switchCalls.push(input as Record<string, boolean>);
              return Effect.tap(state.switchAnswer(), (answer) =>
                Effect.sync(() => {
                  if (answer._tag !== "Switched") return;
                  state.plugins = state.plugins.map((one) =>
                    Object.hasOwn(input, one.package)
                      ? { ...one, enabled: input[one.package] === true }
                      : one,
                  );
                }),
              );
            case "pico/daemon/restart":
              state.restarts += 1;
              return state.restartAnswer();
            case "pico/settings/list":
              return state.listAnswer === undefined
                ? Effect.succeed(state.settings)
                : state.listAnswer();
            case "pico/settings/secrets":
              return state.secretsAnswer === undefined
                ? Effect.succeed(state.secrets)
                : state.secretsAnswer();
            case "pico/settings/save-secret": {
              const given = input as unknown as { key: string; value: string | null };
              state.secretSaves.push(given);
              return Effect.tap(state.secretSaveAnswer(), () =>
                Effect.sync(() => {
                  state.secrets = state.secrets.map((each) =>
                    each.key === given.key ? { ...each, isSet: given.value !== null } : each,
                  );
                }),
              );
            }
            case "pico/settings/save": {
              const given = input as unknown as {
                set: Record<string, Schema.Json>;
                reset: ReadonlyArray<string>;
              };
              state.saves.push(given);
              return Effect.tap(state.saveAnswer(), (answer) =>
                Effect.sync(() => {
                  if (answer._tag !== "Saved") return;
                  state.settings = state.settings.map((each) =>
                    Object.hasOwn(given.set, each.key)
                      ? { ...each, value: given.set[each.key] ?? null }
                      : given.reset.includes(each.key)
                        ? { ...each, value: each.default }
                        : each,
                  );
                }).pipe(Effect.andThen(answer._tag === "Saved" ? tellOfSaves : Effect.void)),
              );
            }
            default:
              return Effect.die(`the double answers no ${action.name}`);
          }
        })) as never,
      subscribe: ((
        action: { readonly name: string },
        input: { keys: ReadonlyArray<string> | null },
      ) =>
        Stream.unwrap(
          Effect.gen(function* () {
            if (action.name !== "pico/settings/watch")
              return yield* Effect.die(`the double streams no ${action.name}`);
            if (!state.connected) return Stream.fail(offline);
            const queue = yield* Queue.unbounded<Schema.Json, Cause.Done>();
            yield* Effect.acquireRelease(
              Effect.sync(
                () => void watchers.set(queue, { keys: input.keys, last: valuesOf(input.keys) }),
              ),
              () => Effect.sync(() => void watchers.delete(queue)),
            );
            yield* Queue.offer(queue, valuesOf(input.keys));
            return Stream.fromQueue(queue);
          }),
        )) as never,
    }),
  );
  return {
    state,
    // The Daemon of the page goes on with each subscription across connections: pico starting again answers
    // every watch again with its first item, and the stream does not end.
    reconnect: Effect.forEach(
      watchers,
      ([queue, watcher]) => Queue.offer(queue, valuesOf(watcher.keys)),
      { discard: true },
    ),
    // The plugins whose UI the window failed to load, from now on.
    loadFailed: (list: ReadonlyArray<UiPlugin.LoadFailure>) => SubscriptionRef.set(failures, list),
    // Another device saved these values: the double changes them and tells every watcher.
    savedElsewhere: (changes: Record<string, Schema.Json>) =>
      Effect.andThen(
        Effect.sync(() => {
          state.settings = state.settings.map((each) =>
            Object.hasOwn(changes, each.key) ? { ...each, value: changes[each.key] ?? null } : each,
          );
        }),
        tellOfSaves,
      ),
    layer: Layer.mergeAll(settingsUi.features, ...others.map((other) => other.features)).pipe(
      Layer.provide(
        Layer.mergeAll(
          Query.layer(),
          daemon,
          Layout.toLayer(() => Effect.void),
          Layer.effect(
            UiPlugin.Loaded,
            Effect.map(
              SubscriptionRef.make<UiPlugin.Contributions>({
                handlers: others.flatMap(({ api, hooks }) =>
                  hooks.map((handler) => ({ ...handler, plugin: api.name })),
                ),
                commands: [],
                sidebars: [],
                tabs: [],
              }),
              (loaded) => ({
                changes: SubscriptionRef.changes(loaded).pipe(
                  Stream.mapEffect((contributions) =>
                    state.controlsDelay === null
                      ? Effect.succeed(contributions)
                      : Effect.as(Effect.sleep(state.controlsDelay), contributions),
                  ),
                ),
                openers: Stream.never,
              }),
            ),
          ),
          noEntries,
          memoryDrafts(),
          memoryCopies(),
          memoryTabs(),
          Layer.succeed(UiPlugin.LoadFailures, SubscriptionRef.changes(failures)),
        ),
      ),
    ),
  };
};

const dom = globalThis as unknown as Window;

let mounted = 0;

// Lets the page's fibers run, and the test clock move 5 ms, until check holds, or a hundred times.
export const settled = (check: () => boolean = () => false, times = 100) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times }),
  );

// Moves the test clock, so that the page's poll does.
export const wait = (duration: Duration.Input) =>
  Effect.andThen(
    TestClock.adjust(duration),
    settled(() => false, 5),
  );

export const open = (built: Layer.Layer<never>, tab: "settings" | "plugins" = "settings") =>
  Effect.gen(function* () {
    const Shown = tab === "settings" ? Settings : Plugins;
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(built)) as Context.Context<never>;
    const Root = Html.component({
      name: "Root",
      props: Schema.Struct({}),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        (Shown.render as (h: unknown, options: unknown) => never)(h, {
          key: "feature",
          props: {},
          fallback: () => h.p("Loading the Feature"),
        }),
    });
    yield* BrowserHost.mountEffect(Root, {}, element as never, {
      head: false,
      key: `page-${(mounted += 1)}`,
    }).pipe(Effect.provideContext(context));
    yield* settled();
    const all = (selector: string) =>
      [...element.querySelectorAll(selector)] as unknown as Array<HTMLElement>;
    const field = (name: string) =>
      all("[data-field]").find((each) => each.getAttribute("data-field") === name);
    return {
      element,
      text: () => element.textContent ?? "",
      all,
      one: (selector: string) => all(selector)[0],
      field,
      texts: (selector: string) => all(selector).map(({ textContent }) => textContent ?? ""),
      bar: () => element.querySelector("[data-bar] [role=status]")?.textContent ?? "",
      barState: () => element.querySelector("[data-bar]")?.getAttribute("data-bar") ?? "",
      click: (target: HTMLElement | undefined, keys: Record<string, boolean> = {}) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to click");
          target.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, ...keys }) as never);
          return settled();
        }),
      type: (target: HTMLElement | undefined, value: string) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to type in");
          (target as unknown as HTMLInputElement).value = value;
          target.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
          target.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
          return settled();
        }),
      toggle: (target: HTMLElement | undefined) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to switch");
          const box = target as unknown as HTMLInputElement;
          box.checked = !box.checked;
          target.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
          return settled();
        }),
      press: (target: HTMLElement | undefined, init: Record<string, unknown>) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to press a key in");
          target.dispatchEvent(
            new dom.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }) as never,
          );
          return settled();
        }),
      byText: (selector: string, text: string) =>
        all(selector).find((each) => (each.textContent ?? "").trim().startsWith(text)),
    };
  });

export type Page = Effect.Success<ReturnType<typeof open>>;

// What the window shows as the mark of the tab of a Feature, each mark the plugin's stream gave, the last the
// current one, from the first instant the tab is followed.
export const followMark = (tab: "settings" | "plugins") =>
  Effect.gen(function* () {
    const key = (tab === "settings" ? Settings : Plugins).key;
    const mark = settingsUi.marks.find((each) => each.key === key);
    if (mark === undefined) return yield* Effect.die(`no mark stream for ${key}`);
    const seen: Array<"unsaved" | null> = [];
    yield* Stream.runForEach(mark.of({}) as Stream.Stream<"unsaved" | null>, (each) =>
      Effect.sync(() => void seen.push(each)),
    ).pipe(Effect.forkScoped);
    yield* Effect.yieldNow;
    return { seen, now: () => seen.at(-1) };
  });

// How many changes a page's record says it counts, which the tab's mark shows.
export const countKept = (tab: "settings" | "plugins") =>
  (
    JSON.parse(globalThis.sessionStorage.getItem(`pico/settings-ui/${tab}`) ?? "null") as {
      count: number;
    } | null
  )?.count;

// What an earlier page of the window left in its session storage: the drafts of the Settings tab, the choices
// of the Plugins tab and how far a restart had come.
export const leaveUnsaved = ({
  drafts = {},
  chosen = {},
  restart = "none",
}: {
  readonly drafts?: object;
  readonly chosen?: Record<string, boolean>;
  readonly restart?: "none" | "asked" | "gone" | "failed";
}) => {
  const keep = (key: string, value: object) =>
    globalThis.sessionStorage.setItem(`pico/settings-ui/${key}`, JSON.stringify(value));
  if (Object.keys(drafts).length > 0)
    keep("settings", { drafts, count: Object.keys(drafts).length });
  if (Object.keys(chosen).length > 0)
    keep("plugins", { chosen, count: Object.keys(chosen).length });
  if (restart !== "none") keep("restart", { restart, at: 0 });
};
