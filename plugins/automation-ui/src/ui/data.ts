import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { AutomationApi, type Line } from "@usepico/automation/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { whilePressed } from "./press.ts";

const { actions } = AutomationApi;

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

// Nothing stays open for a page that is gone: pico has no subscription of this plugin while no page is open.
const idleTimeToLive = "0 seconds";

const Link = Schema.Struct({
  automations: actions.automations.output,
  connected: Schema.Boolean,
});

// A subscription sends nothing while pico is not connected, but a call says so at once. So a cheap call,
// repeated, tells that pico is gone, and the automations, which cost pico a JSON Schema each, are asked for once
// on each connection. The window's connection waits a second before it opens again, so a connection that was lost
// is gone for more than a second, and a call every half second finds it gone.
export class Registry extends Query.StreamService<Registry>()("pico/automation-ui/Registry", {
  success: Link,
  idleTimeToLive,
}) {}

// What Registry says, held back while a press is under way, for the notice that pico is away. The notice
// can move rows, so it waits for the release; Start and Stop go by Registry itself.
export class Notice extends Query.StreamService<Notice>()("pico/automation-ui/Notice", {
  success: Link,
  idleTimeToLive,
}) {}

export class Overviews extends Query.StreamService<Overviews>()("pico/automation-ui/Overviews", {
  success: actions.overview.output,
  error: Schema.String,
  idleTimeToLive,
}) {}

export class Executions extends Query.StreamService<Executions>()("pico/automation-ui/Executions", {
  args: { automation: Schema.String },
  success: actions.watch.output,
  error: Schema.String,
  idleTimeToLive,
}) {}

export class Followed extends Query.StreamService<Followed>()("pico/automation-ui/Followed", {
  args: { execution: Schema.String },
  success: actions.follow.output,
  error: Schema.String,
  idleTimeToLive,
}) {}

export class Lines extends Query.StreamService<Lines>()("pico/automation-ui/Lines", {
  args: { execution: Schema.String },
  success: actions.tail.output,
  error: Schema.String,
  idleTimeToLive,
}) {}

export type LinkState = typeof Link.Type;

interface Polled {
  readonly link: typeof Link.Type;
  // Whether the automations of this connection are in the link.
  readonly listed: boolean;
}

const first: Polled = {
  link: { automations: [], connected: false },
  listed: false,
};

const away = (state: Polled): Polled => ({
  link: { ...state.link, connected: false },
  listed: false,
});

// An execution no one has, so that the answer is a null that costs pico a lookup.
const probe = { execution: "" };

const polled = (daemon: Context.Service.Shape<typeof Daemon>) => (state: Polled) =>
  Effect.gen(function* () {
    const alive = yield* Effect.result(daemon.call(actions.get, probe));
    if (Result.isFailure(alive) && alive.failure._tag === "Offline") return away(state);
    const link = { ...state.link, connected: true };
    if (state.listed) return { ...state, link };
    const listed = yield* Effect.result(daemon.call(actions.automations, {}));
    if (Result.isSuccess(listed))
      return { link: { ...link, automations: listed.success }, listed: true };
    return listed.failure._tag === "Offline" ? away(state) : { ...state, link };
  });

const noticeLayer = Notice.toLayer(
  Effect.sync(
    () => () =>
      Registry.changes({}).pipe(
        Stream.filterMap((result) =>
          Option.match(AsyncResult.value(result), {
            onNone: () => Result.failVoid,
            onSome: Result.succeed,
          }),
        ),
        whilePressed,
      ),
  ),
);

const sources = Layer.mergeAll(
  Registry.toLayer(
    Daemon.useSync(
      (daemon) => () =>
        Stream.fromEffect(Effect.void).pipe(
          Stream.repeat(Schedule.spaced("500 millis")),
          Stream.scanEffect(
            () => first,
            (state) => polled(daemon)(state),
          ),
          Stream.drop(1),
          Stream.map(({ link }) => link),
          Stream.changes,
        ),
    ),
  ),
  Overviews.toLayer(
    Daemon.useSync(
      (daemon) => () =>
        daemon.subscribe(actions.overview, {}).pipe(Stream.mapError(failedText), whilePressed),
    ),
  ),
  Executions.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ automation }) =>
          daemon
            .subscribe(actions.watch, { automation })
            .pipe(Stream.mapError(failedText), whilePressed),
    ),
  ),
  Followed.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ execution }) =>
          daemon
            .subscribe(actions.follow, { execution })
            .pipe(Stream.mapError(failedText), whilePressed),
    ),
  ),
);

export const queries = Layer.mergeAll(
  noticeLayer,
  Lines.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ execution }) =>
          Stream.unwrap(
            Effect.sync(() => {
              // The lines held so far, which each connection goes on from.
              const held = { lines: new Array<Line>() };
              const follow = () =>
                daemon.subscribe(actions.tail, { execution, after: lastSeq(held.lines) }).pipe(
                  Stream.map((items) => {
                    const fresh = items.filter(({ seq }) => seq > lastSeq(held.lines));
                    if (fresh.length > 0) held.lines = [...held.lines, ...fresh];
                    return held.lines;
                  }),
                );
              // A connection that is lost ends the subscription, and the one after it goes on from the last line held,
              // so that pico does not send the lines again.
              return Registry.changes({}).pipe(
                Stream.filterMap((result) =>
                  Option.match(AsyncResult.value(result), {
                    onNone: () => Result.failVoid,
                    onSome: Result.succeed,
                  }),
                ),
                Stream.map(({ connected }) => connected),
                Stream.changes,
                Stream.switchMap((connected) => (connected ? follow() : Stream.empty)),
                Stream.mapError(failedText),
                whilePressed,
              );
            }),
          ),
    ),
  ),
).pipe(Layer.provideMerge(sources));

const lastSeq = (lines: ReadonlyArray<Line>) => lines.at(-1)?.seq ?? 0;
