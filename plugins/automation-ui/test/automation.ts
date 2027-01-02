// Shows pico/automation-ui's Features from its ./ui module in a happy-dom element, over a Daemon double that
// stands for a pico with automations the test registers, executions it pushes, and a connection it cuts.
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import type { Line } from "@usepico/automation/api";
import automationUi from "@usepico/automation-ui/ui";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Window } from "happy-dom";

const offline: DaemonFailed = { _tag: "Offline", reason: "pico/server is not running" };

interface Reader {
  readonly queue: Queue.Queue<Schema.Json>;
  readonly after: number;
}

interface Registered {
  readonly name: string;
  readonly description: string;
  readonly payload: Record<string, Schema.Json>;
  readonly crons: ReadonlyArray<string> | null;
  readonly cronsOn: boolean;
}

export const picoDouble = (
  registered: ReadonlyArray<Registered> = [],
  // The tabs the window has open.
  shown: ReadonlyArray<{ readonly feature: string; readonly props: unknown }> = [],
  // The tabs of the other Spaces.
  elsewhere: ReadonlyArray<{ readonly feature: string; readonly props: unknown }> = [],
) => {
  const channels = new Map<string, { current: Schema.Json | undefined; readers: Set<Reader> }>();
  const channel = (key: string) => {
    const found = channels.get(key) ?? { current: undefined, readers: new Set<Reader>() };
    channels.set(key, found);
    return found;
  };
  const state = {
    connected: true,
    // Whether the request for the automations fails with an error other than pico being away.
    listFails: false,
    registered,
    starts: new Array<Record<string, Schema.Json>>(),
    interrupts: new Array<string>(),
    // What set-crons was asked, and what it answers.
    switches: new Array<{ readonly automation: string; readonly on: boolean }>(),
    switchAnswer: (): Effect.Effect<Schema.Json, DaemonFailed> => Effect.succeed({ _tag: "Saved" }),
    opened: new Array<{ feature: string; props: unknown; where: string }>(),
    // What start answers, as the action's output.
    startAnswer: (): Effect.Effect<Schema.Json, DaemonFailed> =>
      Effect.succeed({ _tag: "Started" }),
    // What get answers for each execution id, which is null for one not in it.
    executions: {} as Record<string, Schema.Json>,
    subscriptions: 0,
    // How many times each action was called, also while pico was away.
    calls: new Map<string, number>(),
    // The seq after which each subscription to a log began.
    tails: new Array<number | undefined>(),
  };
  const keyOf = (action: string, input: unknown) => `${action} ${JSON.stringify(input)}`;
  const daemon = Layer.succeed(
    Daemon,
    Daemon.of({
      call: ((action: { readonly name: string }, input: Record<string, Schema.Json>) =>
        Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
          state.calls.set(action.name, (state.calls.get(action.name) ?? 0) + 1);
          if (!state.connected) return Effect.fail(offline);
          switch (action.name) {
            case "pico/automation/get":
              return Effect.succeed(state.executions[input["execution"] as string] ?? null);
            case "pico/automation/automations":
              return state.listFails
                ? Effect.fail({ _tag: "Failed", message: "could not list" } as DaemonFailed)
                : Effect.succeed(state.registered);
            case "pico/automation/start":
              state.starts.push(input);
              return state.startAnswer();
            case "pico/automation/set-crons":
              state.switches.push({
                automation: input["automation"] as string,
                on: input["on"] as boolean,
              });
              return state.switchAnswer();
            case "pico/automation/interrupt":
              state.interrupts.push(input["execution"] as string);
              return Effect.succeed({ _tag: "Interrupting" });
            default:
              return Effect.die(`the double answers no ${action.name}`);
          }
        })) as never,
      subscribe: ((action: { readonly name: string }, input: { readonly after?: number }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            if (action.name === "pico/automation/tail") state.tails.push(input.after);
            const { current, readers } = channel(
              keyOf(action.name, { ...input, after: undefined }),
            );
            const reader: Reader = {
              queue: yield* Queue.unbounded<Schema.Json>(),
              after: input.after ?? 0,
            };
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                readers.add(reader);
                state.subscriptions += 1;
              }),
              () =>
                Effect.sync(() => {
                  readers.delete(reader);
                  state.subscriptions -= 1;
                }),
            );
            if (current !== undefined && state.connected)
              yield* Queue.offer(reader.queue, fresh(action.name, current, reader.after));
            return Stream.fromQueue(reader.queue);
          }),
        )) as never,
    }),
  );
  const fresh = (action: string, value: Schema.Json, after: number): Schema.Json =>
    action === "pico/automation/tail"
      ? ((value as unknown as ReadonlyArray<Line>).filter(({ seq }) => seq > after) as never)
      : value;
  // Sends the readers of the stream this value, which a new connection sends again.
  const push = (action: string, input: unknown, value: Schema.Json) =>
    Effect.suspend(() => {
      const found = channel(keyOf(action, input));
      found.current = value;
      if (!state.connected) return Effect.void;
      return Effect.forEach(
        found.readers,
        (reader) => {
          const out = fresh(action, value, reader.after);
          return Array.isArray(out) && out.length === 0 && action === "pico/automation/tail"
            ? Effect.void
            : Queue.offer(reader.queue, out);
        },
        { discard: true },
      );
    });
  // The connection ends for this long, and a new one sends each reader what it has.
  const restartFor = (gap: Duration.Input) =>
    Effect.gen(function* () {
      state.connected = false;
      yield* wait(gap);
      state.connected = true;
      for (const [key, { current, readers }] of channels)
        if (current !== undefined)
          for (const reader of readers) {
            // A subscription still open when the connection is back begins again with the seq it began with.
            if (key.startsWith("pico/automation/tail ")) state.tails.push(reader.after);
            yield* Queue.offer(reader.queue, fresh(key.split(" ")[0] ?? "", current, reader.after));
          }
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
          }),
      ),
    ),
    Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    noEntries,
    memoryCopies(),
    memoryDrafts(),
    memoryTabs(
      Stream.concat(
        Stream.succeed({ near: shown, others: elsewhere, panel: shown, sidebar: null }),
        Stream.never,
      ),
    ),
  ).pipe(withLines);
  return {
    state,
    overview: (value: Schema.Json) => push("pico/automation/overview", {}, value),
    executions: (automation: string, value: Schema.Json) =>
      push("pico/automation/watch", { automation }, value),
    follow: (execution: string, value: Schema.Json) =>
      push("pico/automation/follow", { execution }, value),
    // All the lines the execution has; a reader gets those after the seq it began at.
    lines: (execution: string, all: ReadonlyArray<Line>) =>
      push("pico/automation/tail", { execution }, all as never),
    // The connection ends, and a new one sends each reader what it has.
    restart: restartFor("2 seconds"),
    restartFor,
    // What the plugin's layer and its commands read.
    services,
    layer: automationUi.features.pipe(Layer.provide(services)),
  };
};

const dom = globalThis as unknown as Window;

let mounted = 0;

// Lets the page's fibers run, and the test clock move 5 ms, until check holds, or a hundred times.
export const settled = (check: () => boolean = () => false, times = 100) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times }),
  );

// Moves the test clock, so that a page that ticks or polls does.
export const wait = (duration: Duration.Input) =>
  Effect.andThen(
    TestClock.adjust(duration),
    settled(() => false, 5),
  );

export const show = <F extends { readonly props: Schema.Codec<unknown, unknown> }>(
  feature: F & { render: (...args: never[]) => unknown },
  props: F["props"]["Type"],
  built: Layer.Layer<never>,
) =>
  Effect.gen(function* () {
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
        (feature.render as (h: unknown, options: unknown) => never)(h, {
          key: "feature",
          props,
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
    return {
      element,
      text: () => element.textContent ?? "",
      all,
      one: (selector: string) => all(selector)[0],
      texts: (selector: string) => all(selector).map(({ textContent }) => textContent ?? ""),
      alerts: () =>
        all('[role="alert"]')
          .map(({ textContent }) => textContent ?? "")
          .filter((text) => text !== ""),
      click: (target: HTMLElement | undefined, keys: Record<string, boolean> = {}) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to click");
          target.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, ...keys }) as never);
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
      type: (target: HTMLElement | undefined, value: string) =>
        Effect.suspend(() => {
          if (target === undefined) return Effect.die("nothing to type in");
          (target as unknown as HTMLInputElement).value = value;
          target.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
          target.dispatchEvent(new dom.Event("change", { bubbles: true }) as never);
          return settled();
        }),
      byText: (selector: string, text: string) =>
        all(selector).find((each) => (each.textContent ?? "").trim().startsWith(text)),
    };
  });

export type Page = Effect.Success<
  ReturnType<typeof show<{ readonly props: Schema.Codec<unknown, unknown> }>>
>;
