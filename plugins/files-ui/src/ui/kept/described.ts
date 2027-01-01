import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type Copies, type Daemon } from "@usepico/ui/client";
import type * as Context from "effect/Context";
import { FilesUiApi } from "../../actions.ts";
import { FileDescription, FileState } from "../../schemas.ts";
import { Offline, orOffline } from "../queries.ts";

const DescriptionJson = Schema.fromJsonString(FileDescription);
const encodeDescription = Schema.encodeSync(DescriptionJson);
const decodeDescription = Schema.decodeUnknownOption(DescriptionJson);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

// The description kept of a file is what shows which views to offer while pico is not there, with the
// bytes each view keeps beside it.
const described = "file";

// The copies of a path that is gone or is no file: the one kept under the path as given and the ones
// under the absolute path the description of an earlier visit named.
// began is taken in the step that hears the path is gone, so that a file written again at once keeps
// what is put for it afterwards.
const forget = (copies: Context.Service.Shape<typeof Copies>, path: string, began: number) =>
  Effect.gen(function* () {
    const kept = yield* copies.get(path, described);
    const file = kept === null ? Option.none() : decodeDescription(decoder.decode(kept.data));
    if (Option.isSome(file) && file.value.path !== path)
      yield* copies.delete(file.value.path, began);
    yield* copies.delete(path, began);
  });

// What a path is: what pico says as it changes, and until it says, the description this device kept of it.
// The kept one is shown only while pico has said nothing, and Offline never replaces it.
export const describing = <A extends { readonly _tag: string }>(
  daemon: Context.Service.Shape<typeof Daemon>,
  copies: Context.Service.Shape<typeof Copies>,
  path: string,
  seen: (state: FileState) => Stream.Stream<A>,
) =>
  Stream.callback<A | typeof Offline.Type, string>((queue) =>
    Effect.gen(function* () {
      let heard = false;
      let shownCopy = false;
      const live = orOffline(daemon, daemon.subscribe(FilesUiApi.actions.watch, { path })).pipe(
        Stream.switchMap((item): Stream.Stream<A | typeof Offline.Type, never> => {
          if (item._tag === "Offline") return Stream.succeed(item);
          if (item._tag !== "Found" || item.file.kind !== "file")
            return Stream.fromEffect(
              Effect.flatMap(copies.begin, (began) =>
                Effect.forkDetach(forget(copies, path, began)),
              ),
            ).pipe(Stream.flatMap(() => seen(item)));
          const { file } = item;
          return Stream.fromEffect(
            Effect.gen(function* () {
              const began = yield* copies.begin;
              const data = encoder.encode(encodeDescription(file));
              for (const key of new Set([file.path, path]))
                yield* Effect.forkDetach(copies.put(key, described, { meta: "", data, began }));
            }),
          ).pipe(Stream.flatMap(() => seen(item)));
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
          const file = kept === null ? Option.none() : decodeDescription(decoder.decode(kept.data));
          if (Option.isNone(file) || file.value.kind !== "file") return;
          const state: FileState = { _tag: "Found", file: file.value };
          yield* Stream.runForEach(seen(state), (item) =>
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
