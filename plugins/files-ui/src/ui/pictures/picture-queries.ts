import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Copies, Daemon } from "@usepico/ui/client";
import { isSvgName } from "../../picture.ts";
import { ContentHash, Dimensions, FileState, readLimit } from "../../schemas.ts";
import { describing } from "../kept/described.ts";
import { keepDrawn, objectUrl } from "./object-url.ts";
import { Offline } from "../queries.ts";
import { reading } from "../kept/reading.ts";

// An entry outlives the view that asked for it by this long, which carries a picture over the moment when
// an edit of its document gives the block it stands in another key and so another view.
const carried = "3 seconds";

// macOS reports a file open for writing only at its first write and at its close (issue #648), so a cut picture waits 3 s.
const patience = "3 seconds";

// A picture that is replaced keeps the object URL of the one it replaced for this long, which is more than
// the window takes to draw the new one.
const handover = "1 second";

// A picture that is near for less than this is not read, as when the page scrolls past it.
const wait = "200 millis";

export class Pictured extends Query.StreamService<Pictured>()("pico/files-ui/Pictured", {
  args: { path: Schema.String },
  success: Schema.Struct({
    path: Schema.String,
    state: Schema.Union([FileState, Offline]),
  }),
  error: Schema.String,
  idleTimeToLive: carried,
}) {}

export const Drawn = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag("Drawn"),
    path: Schema.String,
    url: Schema.String,
    hash: ContentHash,
    dimensions: Schema.optionalKey(Dimensions),
  }),
  Schema.Struct({ _tag: Schema.tag("Broken"), path: Schema.String }),
  Schema.Struct({ _tag: Schema.tag("Offline"), path: Schema.String }),
  Schema.Struct({ _tag: Schema.tag("Failed"), path: Schema.String, message: Schema.String }),
]);
export type Drawn = typeof Drawn.Type;

export class Pixels extends Query.StreamService<Pixels>()("pico/files-ui/Pixels", {
  args: { path: Schema.String },
  success: Drawn,
  error: Schema.String,
  idleTimeToLive: "0 millis",
}) {}

// What the stream of a path had drawn when it ended, for the next stream of that path to take over. A query
// entry ends with the view that asked for it, and the view of an edited document is another one, which would
// otherwise start from an empty box and read the file again.
interface Held {
  readonly scope: Scope.Closeable;
  readonly drawn: Extract<Drawn, { readonly _tag: "Drawn" }>;
  readonly version: string;
}

const parkedOf = new WeakMap<object, Map<string, Held>>();
const parkedFor = (daemon: object) => {
  const known = parkedOf.get(daemon);
  if (known !== undefined) return known;
  const made = new Map<string, Held>();
  parkedOf.set(daemon, made);
  return made;
};

type Found = Extract<FileState, { readonly _tag: "Found" }>["file"];
type Whole = Extract<Found, { readonly kind: "file" }>;

export const isPicture = (file: Found) =>
  file.kind === "file" && (file.content === "image" || isSvgName(file.path));

const pixelsOf = (
  daemon: Context.Service.Shape<typeof Daemon>,
  copies: Context.Service.Shape<typeof Copies>,
  context: Context.Context<Daemon | Copies>,
  path: string,
) =>
  Stream.callback<Drawn, string>((queue) =>
    Effect.gen(function* () {
      let screen: ContentHash | null = null;
      const emit = (item: Drawn) => {
        screen = item._tag === "Drawn" ? item.hash : null;
        Queue.offerUnsafe(queue, item);
      };
      const parked = parkedFor(daemon);
      let held: Held | undefined;
      const found = parked.get(path);
      if (found !== undefined) {
        parked.delete(path);
        held = found;
        emit(found.drawn);
      } else yield* Effect.sleep(wait);
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          const leaving = held;
          if (leaving === undefined) return;
          const before = parked.get(path);
          if (before !== undefined) yield* Scope.close(before.scope, Exit.void);
          parked.set(path, leaving);
          yield* Effect.sleep(carried).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                if (parked.get(path) !== leaving) return Effect.void;
                parked.delete(path);
                return Scope.close(leaving.scope, Exit.void);
              }),
            ),
            Effect.forkDetach,
          );
        }),
      );
      const draw = (file: Whole, data: Uint8Array, hash: ContentHash) =>
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          let adopted = false;
          yield* Effect.gen(function* () {
            const { url, whole, size } = yield* objectUrl(file.path, data).pipe(
              Scope.provide(scope),
            );
            if (!whole && held !== undefined) yield* Effect.sleep(patience);
            if (!whole) {
              emit({ _tag: "Broken", path });
              return;
            }
            const drawn = {
              _tag: "Drawn" as const,
              path,
              url,
              hash,
              ...(size === undefined ? {} : { dimensions: size }),
            };
            emit(drawn);
            keepDrawn(path, url, size);
            const old = held;
            held = { scope, drawn, version: file.version };
            adopted = true;
            if (old !== undefined)
              yield* Effect.sleep(handover).pipe(
                Effect.andThen(Scope.close(old.scope, Exit.void)),
                Effect.forkDetach,
              );
          }).pipe(
            Effect.ensuring(
              Effect.suspend(() => (adopted ? Effect.void : Scope.close(scope, Exit.void))),
            ),
          );
        });
      const read = (file: Whole) =>
        reading(file.path, "bytes", screen).pipe(
          Stream.runForEach((message) => {
            switch (message._tag) {
              case "Got":
                return draw(file, message.data, message.hash);
              case "Offline":
                return Effect.sync(() => {
                  if (screen === null) emit({ _tag: "Offline", path });
                });
              case "Failed":
                return Effect.sync(() => emit({ _tag: "Failed", path, message: message.message }));
              default:
                return Effect.void;
            }
          }),
          Effect.provideContext(context),
        );
      yield* Effect.forkScoped(
        Stream.runForEach(
          describing(daemon, copies, path, (state) => Stream.succeed(state)).pipe(
            Stream.flatMap((state) =>
              state._tag === "Found" &&
              state.file.kind === "file" &&
              isPicture(state.file) &&
              state.file.size <= readLimit
                ? Stream.succeed(state.file)
                : Stream.empty,
            ),
            Stream.changesWith((a, b) => a.version === b.version),
            Stream.switchMap((file) =>
              held?.version === file.version ? Stream.empty : Stream.fromEffect(read(file)),
            ),
          ),
          () => Effect.void,
        ).pipe(Effect.catch((message) => Queue.fail(queue, message))),
      );
    }),
  );

export const pictureQueries = Layer.mergeAll(
  Pictured.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      return ({ path }) =>
        describing(daemon, copies, path, (state) => Stream.succeed(state)).pipe(
          Stream.map((state) => ({ path, state })),
        );
    }),
  ),
  Pixels.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const context = yield* Effect.context<Daemon | Copies>();
      return ({ path }) => pixelsOf(daemon, copies, context, path);
    }),
  ),
);
