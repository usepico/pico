import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Copies, Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "../actions.ts";
import { FilesUi, Viewer } from "../api.ts";
import { FileDescription, FileState } from "../schemas.ts";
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

export class Nearest extends Query.StreamService<Nearest>()("pico/files-ui/Nearest", {
  args: { path: Schema.String },
  success: Schema.NullOr(Schema.String),
  idleTimeToLive,
}) {}

const DescriptionJson = Schema.fromJsonString(FileDescription);
const encodeDescription = Schema.encodeSync(DescriptionJson);
const decodeDescription = Schema.decodeUnknownOption(DescriptionJson);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

// The description kept of a file is what shows which views to offer while pico is not there, with the
// bytes each view keeps beside it.
const described = "file";

export const pageQueries = Layer.mergeAll(
  Opened.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const run = yield* FilesUi.hooks.viewers.runner;
      const seenOf = (state: FileState): Stream.Stream<typeof Seen.Type> =>
        state._tag !== "Found"
          ? Stream.succeed({ _tag: "Seen" as const, state, viewers: [] })
          : run(Stream.succeed({ file: state.file, viewers: [] })).pipe(
              Stream.map(({ viewers }) => ({ _tag: "Seen" as const, state, viewers })),
            );
      // The copies of a path that is gone or is no file: the one kept under the path as given and the ones
      // under the absolute path the description of an earlier visit named.
      // began is taken in the step that hears the path is gone, so that a file written again at once keeps
      // what is put for it afterwards.
      const forget = (path: string, began: number) =>
        Effect.gen(function* () {
          const kept = yield* copies.get(path, described);
          const file = kept === null ? Option.none() : decodeDescription(decoder.decode(kept.data));
          if (Option.isSome(file) && file.value.path !== path)
            yield* copies.delete(file.value.path, began);
          yield* copies.delete(path, began);
        });
      return ({ path }) =>
        Stream.callback<Item, string>((queue) =>
          Effect.gen(function* () {
            let heard = false;
            let shownCopy = false;
            const live = orOffline(
              daemon,
              daemon.subscribe(FilesUiApi.actions.watch, { path }),
            ).pipe(
              Stream.switchMap((item): Stream.Stream<Item, never> => {
                if (item._tag === "Offline") return Stream.succeed(item);
                if (item._tag !== "Found" || item.file.kind !== "file")
                  return Stream.fromEffect(
                    Effect.flatMap(copies.begin, (began) => Effect.forkDetach(forget(path, began))),
                  ).pipe(Stream.flatMap(() => seenOf(item)));
                const { file } = item;
                return Stream.fromEffect(
                  Effect.gen(function* () {
                    const began = yield* copies.begin;
                    const data = encoder.encode(encodeDescription(file));
                    for (const key of new Set([file.path, path]))
                      yield* Effect.forkDetach(
                        copies.put(key, described, { meta: "", data, began }),
                      );
                  }),
                ).pipe(Stream.flatMap(() => seenOf(item)));
              }),
            );
            yield* Effect.forkScoped(
              Stream.runForEach(live, (item) =>
                Effect.sync(() => {
                  if (item._tag === "Offline" && shownCopy) return;
                  if (item._tag !== "Offline") heard = true;
                  Queue.offerUnsafe(queue, item);
                }),
              ).pipe(Effect.catch((message) => Queue.fail(queue, message))),
            );
            yield* Effect.forkScoped(
              Effect.gen(function* () {
                const kept = yield* copies.get(path, described);
                const file =
                  kept === null ? Option.none() : decodeDescription(decoder.decode(kept.data));
                if (Option.isNone(file) || file.value.kind !== "file") return;
                const state: FileState = { _tag: "Found", file: file.value };
                yield* Stream.runForEach(seenOf(state), (item) =>
                  Effect.sync(() => {
                    if (heard) return;
                    shownCopy = true;
                    Queue.offerUnsafe(queue, item);
                  }),
                );
              }),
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
