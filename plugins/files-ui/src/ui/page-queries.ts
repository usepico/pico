import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "../actions.ts";
import { FilesUi, Viewer } from "../api.ts";
import { FileState } from "../schemas.ts";
import { crumbsOf } from "./names.ts";
import { idleTimeToLive, Offline, orOffline } from "./queries.ts";

export const Seen = Schema.Struct({
  _tag: Schema.tag("Seen"),
  state: FileState,
  viewers: Schema.Array(Viewer),
});

type Item = typeof Seen.Type | typeof Offline.Type;

export class Opened extends Query.StreamService<Opened>()("pico/files-ui/Opened", {
  args: { path: Schema.String },
  success: Schema.Union([Seen, Offline]),
  error: Schema.String,
  idleTimeToLive,
}) {}

// The path of the nearest folder above path that exists, which is null when none does.
export class Nearest extends Query.StreamService<Nearest>()("pico/files-ui/Nearest", {
  args: { path: Schema.String },
  success: Schema.NullOr(Schema.String),
  idleTimeToLive,
}) {}

export const pageQueries = Layer.mergeAll(
  Opened.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const run = yield* FilesUi.hooks.viewers.runner;
      return ({ path }) =>
        orOffline(daemon, daemon.subscribe(FilesUiApi.actions.watch, { path })).pipe(
          Stream.switchMap((item): Stream.Stream<Item, never> => {
            if (item._tag === "Offline") return Stream.succeed(item);
            if (item._tag !== "Found")
              return Stream.succeed({ _tag: "Seen" as const, state: item, viewers: [] });
            return run(Stream.succeed({ file: item.file, viewers: [] })).pipe(
              Stream.map(({ viewers }) => ({ _tag: "Seen" as const, state: item, viewers })),
            );
          }),
        );
    }),
  ),
  Nearest.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ path }) =>
          Stream.fromEffect(
            Effect.gen(function* () {
              for (const { path: folder } of crumbsOf(path).slice(0, -1).toReversed()) {
                const first = yield* Stream.runHead(
                  daemon.subscribe(FilesUiApi.actions.watch, { path: folder }),
                ).pipe(Effect.orElseSucceed(() => Option.none()));
                if (
                  Option.exists(
                    first,
                    (state) => state._tag === "Found" && state.file.kind === "directory",
                  )
                )
                  return folder;
              }
              return null;
            }),
          ),
    ),
  ),
);
