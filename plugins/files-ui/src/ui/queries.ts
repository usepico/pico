import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { FilesUiApi } from "../actions.ts";
import { Listing } from "../schemas.ts";

const { list, read } = FilesUiApi.actions;

export const idleTimeToLive = "0 seconds";

export const Offline = Schema.Struct({ _tag: Schema.tag("Offline") });
const offline = { _tag: "Offline" } as const;

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

// A subscription is silent while pico is not connected, so each second until its first item a call that
// fails at once says whether pico is there: any answer but Offline does.
export const orOffline = <A>(
  daemon: Context.Service.Shape<typeof Daemon>,
  source: Stream.Stream<A, DaemonFailed>,
) =>
  Stream.callback<A | typeof Offline.Type, string>((queue) =>
    Effect.gen(function* () {
      let heard = false;
      yield* Effect.forkScoped(
        Stream.runForEach(source, (item) =>
          Effect.sync(() => {
            heard = true;
            Queue.offerUnsafe(queue, item);
          }),
        ).pipe(Effect.catch((failed) => Queue.fail(queue, failedText(failed)))),
      );
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          while (!heard) {
            yield* Effect.sleep("1 second");
            if (heard) return;
            const answer = yield* Effect.result(daemon.call(read, { path: "", length: 1 }));
            if (answer._tag === "Failure" && answer.failure._tag === "Offline")
              Queue.offerUnsafe(queue, offline);
            else return;
          }
        }),
      );
    }),
  );

export class Listed extends Query.StreamService<Listed>()("pico/files-ui/Listed", {
  args: { path: Schema.String },
  success: Schema.Union([Listing, Offline]),
  error: Schema.String,
  idleTimeToLive,
}) {}

// Whether pico is there. A subscription is silent while pico is not connected, but a call that fails at
// once says so, and a connection that was lost stays gone for more than a second, so a call every half second
// finds it.
export class Link extends Query.StreamService<Link>()("pico/files-ui/Link", {
  success: Schema.Struct({ connected: Schema.Boolean }),
  idleTimeToLive,
}) {}

export const queries = Layer.mergeAll(
  Link.toLayer(
    Daemon.useSync(
      (daemon) => () =>
        Stream.fromEffect(Effect.result(daemon.call(read, { path: "", length: 1 }))).pipe(
          Stream.repeat(Schedule.spaced("500 millis")),
          Stream.map((result) => ({
            connected: !(result._tag === "Failure" && result.failure._tag === "Offline"),
          })),
          Stream.changes,
        ),
    ),
  ),
  Listed.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ path }) =>
          orOffline(daemon, daemon.subscribe(list, { path })),
    ),
  ),
);
