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
import { reading, type Screen } from "../kept/reading.ts";

// An entry outlives the view that asked for it by this long, which carries a picture over the moment when
// an edit of its document gives the block it stands in another key and so another view.
const carried = "3 seconds";

// A picture still being written is cut when it is read, and the next look at the file comes within 2 s, so a cut picture waits 3 s before it counts as broken.
const patience = "3 seconds";

// A picture that is replaced keeps the object URL of the one it replaced for this long, which is more than
// the window takes to draw the new one.
const handover = "1 second";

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
  idleTimeToLive: carried,
}) {}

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
      let screen: Screen | null = null;
      const emit = (item: Drawn) => {
        screen = null;
        Queue.offerUnsafe(queue, item);
      };
      const outer = yield* Effect.scope;
      let held: Scope.Closeable | undefined;
      const draw = (file: Whole, data: Uint8Array, hash: ContentHash, kept: boolean) =>
        Effect.gen(function* () {
          const scope = yield* Scope.fork(outer);
          let adopted = false;
          yield* Effect.gen(function* () {
            const { url, whole, size } = yield* objectUrl(file.path, data).pipe(
              Scope.provide(scope),
            );
            if (!whole && kept) return;
            if (!whole && held !== undefined) yield* Effect.sleep(patience);
            if (!whole) {
              emit({ _tag: "Broken", path });
              const old = held;
              held = undefined;
              if (old !== undefined) yield* Scope.close(old, Exit.void);
              return;
            }
            keepDrawn(path, url, size);
            emit({
              _tag: "Drawn",
              path,
              url,
              hash,
              ...(size === undefined ? {} : { dimensions: size }),
            });
            screen = { hash, data, offset: 0, reading: "bytes" };
            const old = held;
            held = scope;
            adopted = true;
            if (old !== undefined)
              yield* Effect.sleep(handover).pipe(
                Effect.andThen(Scope.close(old, Exit.void)),
                Effect.forkIn(outer),
              );
          }).pipe(
            Effect.ensuring(
              Effect.suspend(() => (adopted ? Effect.void : Scope.close(scope, Exit.void))),
            ),
          );
        });
      const release = Effect.suspend(() => {
        const old = held;
        held = undefined;
        screen = null;
        return old === undefined ? Effect.void : Scope.close(old, Exit.void);
      });
      const read = (file: Whole) =>
        reading(file.path, "bytes", screen).pipe(
          Stream.runForEach((message) => {
            switch (message._tag) {
              case "Got":
                return draw(file, message.data, message.hash, message.kept);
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
              state._tag === "Found"
                ? Stream.succeed(
                    state.file.kind === "file" &&
                      isPicture(state.file) &&
                      state.file.size <= readLimit
                      ? { file: state.file }
                      : ("release" as const),
                  )
                : state._tag === "Missing"
                  ? Stream.succeed("release" as const)
                  : Stream.empty,
            ),
            Stream.changesWith((a, b) =>
              a === "release" || b === "release" ? a === b : a.file.version === b.file.version,
            ),
            Stream.switchMap((step) =>
              step === "release"
                ? Stream.fromEffect(Effect.sleep(patience).pipe(Effect.andThen(release)))
                : Stream.fromEffect(read(step.file)),
            ),
          ),
          () => Effect.void,
        ).pipe(Effect.catch((message) => Queue.fail(queue, message))),
      );
    }),
  );

// A file that was a picture and is now a file that is none, such as a PNG a program has opened for writing and
// not written yet, keeps its picture on screen for this long before it is reported as no picture.
const holdingPicture = (
  states: Stream.Stream<
    { readonly path: string; readonly state: typeof Pictured.success.Type.state },
    string
  >,
) =>
  Stream.unwrap(
    Effect.sync(() => {
      let was = false;
      return states.pipe(
        Stream.switchMap((item) => {
          const { state } = item;
          if (state._tag !== "Found" || state.file.kind !== "file") {
            was = false;
            return Stream.succeed(item);
          }
          if (isPicture(state.file)) {
            was = true;
            return Stream.succeed(item);
          }
          if (!was) return Stream.succeed(item);
          return Stream.fromEffect(
            Effect.sleep(patience).pipe(
              Effect.map(() => {
                was = false;
                return item;
              }),
            ),
          );
        }),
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
          holdingPicture,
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
