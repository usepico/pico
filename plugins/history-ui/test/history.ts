// Shows pico/history-ui's search box group from its ./ui module over a Daemon double that stands for a pico whose
// history holds the hits the test sets, whose sessions have titles and children, and whose connection it cuts.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import { type Hit } from "@usepico/history/api";
import { PaletteSource } from "@usepico/palette-ui/api";
import historyUi from "@usepico/history-ui/ui";
import { messagesType } from "@usepico/history-ui/api";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";

export const session = (n: number) => `01KDVDNA006WS0A7AS7VS1T4T${n}`;

export const hit = (
  n: number,
  seq: number,
  snippet: string,
  matches: ReadonlyArray<readonly [number, number]>,
): Hit => ({
  session: session(n) as Hit["session"],
  seq: seq as Hit["seq"],
  at: "2025-05-01T10:00:00",
  role: "user",
  snippet,
  matches: matches.map(([from, to]) => [from, to] as const),
});

export const picoDouble = Effect.gen(function* () {
  const state = {
    hits: [] as ReadonlyArray<Hit>,
    searches: [] as Array<Record<string, unknown>>,
    failure: null as DaemonFailed | null,
    subscribed: [] as Array<string>,
  };
  const children = yield* SubscriptionRef.make<
    ReadonlyArray<{ readonly parent: string; readonly child: string }> | DaemonFailed | "quiet"
  >([]);
  type Titled = ReadonlyArray<{ readonly session: string; readonly title: string | null }>;
  const titles = yield* SubscriptionRef.make<Titled | DaemonFailed>([]);
  const archived = yield* SubscriptionRef.make<ReadonlyArray<string>>([]);
  const connections = yield* SubscriptionRef.make(0);
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: Record<string, unknown>) =>
      Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
        if (action.name !== "pico/history/search")
          return Effect.die(`the double answers no ${action.name}`);
        state.searches.push(input);
        if (state.failure !== null) return Effect.fail(state.failure);
        return Effect.succeed({
          hits: state.hits,
          more: false,
          total: state.hits.length,
          text: "",
        });
      })) as never,
    subscribe: ((action: { readonly name: string }) => {
      state.subscribed.push(action.name);
      if (action.name === "pico/sessions/children")
        return SubscriptionRef.changes(children).pipe(
          Stream.flatMap((now) =>
            now === "quiet"
              ? Stream.never
              : Array.isArray(now)
                ? Stream.succeed(now)
                : Stream.fail(now as DaemonFailed),
          ),
        );
      if (action.name === "pico/titles/list")
        return SubscriptionRef.changes(titles).pipe(
          Stream.flatMap((now) =>
            Array.isArray(now) ? Stream.succeed(now) : Stream.fail(now as DaemonFailed),
          ),
        );
      if (action.name === "pico/loop/states")
        return SubscriptionRef.changes(archived).pipe(
          Stream.map((ids) => ids.map((session) => ({ session, archived: true }))),
        );
      if (action.name === "pico/transcript/sessions")
        return SubscriptionRef.changes(connections).pipe(Stream.map(() => []));
      return Stream.die(`the double answers no ${action.name}`);
    }) as never,
  });
  const layer = historyUi.features.pipe(
    Layer.provide(
      Layer.mergeAll(
        Query.layer(),
        Layer.succeed(Daemon, daemon),
        Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
        Layout.toLayer(() => Effect.void),
        memoryDrafts(),
        memoryTabs(Stream.never),
        noEntries,
        memoryCopies(),
      ).pipe(withLines),
    ),
  );
  const context = yield* Layer.build(layer);
  const source = Option.getOrThrow(Context.getOption(context, PaletteSource(messagesType)));
  return {
    state,
    source,
    setChildren: (now: ReadonlyArray<string> | DaemonFailed | "quiet") =>
      SubscriptionRef.set(
        children,
        typeof now === "string" || !Array.isArray(now)
          ? (now as DaemonFailed | "quiet")
          : now.map((child) => ({ parent: session(0), child })),
      ),
    setArchived: (ids: ReadonlyArray<string>) => SubscriptionRef.set(archived, ids),
    setTitles: (now: Titled | DaemonFailed) => SubscriptionRef.set(titles, now),
    // The next connection: pico lists its sessions again.
    reconnect: SubscriptionRef.update(connections, (n) => n + 1),
  };
});

// Lets the window's fibers run, and the test clock move 5 ms, until the fiber is done, or a thousand times.
export const finished = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: () => fiber.pollUnsafe() !== undefined, times: 1_000 }),
    Effect.andThen(Fiber.join(fiber)),
  );

// What the source answers for a query, once it has waited as long as it does before it calls.
export const answerFor = (double: Effect.Success<typeof picoDouble>, query: string) =>
  Effect.flatMap(
    Effect.forkScoped(Effect.exit(Stream.runHead(double.source.search(query)))),
    finished,
  );
