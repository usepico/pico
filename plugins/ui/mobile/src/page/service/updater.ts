import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { DaemonApi } from "@usepico/daemon/api";
import { Connection } from "@usepico/ui-page/front-end";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import type { Pages } from "./pages.ts";

export type Progress =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Fetching"; readonly done: number; readonly total: number }
  | { readonly _tag: "Failed"; readonly reason: string };

// When a page that is ready may replace the shown one, and what the shown page keeps before it goes.
export interface Handover {
  // Whether the page may go now: the user has not touched it since the app was opened or came to the front,
  // or the app is not in front.
  readonly mayGo: Effect.Effect<boolean>;
  // Ends once mayGo holds.
  readonly moment: Effect.Effect<void>;
  // Ends once the user touches the page, or the app comes to the front or leaves it.
  readonly change: Effect.Effect<void>;
  // Ends with true once the page has written all it keeps on the device, and with false when that took longer
  // than a swap may wait.
  readonly kept: Effect.Effect<boolean>;
}

const message = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

// How many files of a page are asked for at once: each answer takes a round trip, and the link is not the limit.
const filesAtOnce = 6;

interface UpdateOptions {
  readonly pages: Pages;
  readonly progress: (progress: Progress) => Effect.Effect<void>;
  // Tells that the page id is whole on the phone and waits for its moment, or with null that none waits.
  readonly ready: (id: string | null) => Effect.Effect<void>;
  // Runs when follow has the first state of the connection, also a disconnected one.
  readonly linked?: Effect.Effect<void>;
}

// Fetches the page pico runs with, file by file into the app, and makes it ready once it is whole. A file the
// app holds is not fetched again, so a fetch that was cut goes on where it stopped. Ends when pico has no other
// page than the shown one, and fails with why it could not.
export const update = ({ pages, progress, ready }: UpdateOptions) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const page = yield* Effect.mapError(daemon.call(DaemonApi.actions.page, {}), message);
    yield* pages.offered(page.id);
    const status = yield* pages.status;
    // A page that is ready for another pico page than this one has gone, and with it the wait for its moment.
    if (status.ready === null) yield* ready(null);
    if (page.id === status.shown || page.id === status.refused?.id)
      return yield* progress({ _tag: "Idle" });
    if (page.id === status.ready) return yield* ready(page.id);
    const missing = yield* pages.begin(page);
    const sizes = new Map(page.files.map(({ path, size }) => [path, size]));
    const total = missing.reduce((sum, path) => sum + (sizes.get(path) ?? 0), 0);
    let done = 0;
    yield* progress({ _tag: "Fetching", done, total });
    yield* Effect.forEach(
      missing,
      (path) =>
        Effect.gen(function* () {
          const file = yield* Effect.mapError(
            daemon.call(DaemonApi.actions["page-file"], { id: page.id, path }),
            message,
          );
          if (file._tag === "Refused")
            return yield* Effect.fail(
              `pico no longer has the page it was sending (${file.reason})`,
            );
          yield* pages.put(page.id, path, file.base64);
          done += sizes.get(path) ?? 0;
          yield* progress({ _tag: "Fetching", done, total });
        }),
      { concurrency: filesAtOnce, discard: true },
    );
    // The app makes the page whole once no page is on trial.
    while (!(yield* pages.finish(page.id))) yield* Effect.sleep("1 second");
    yield* progress({ _tag: "Idle" });
    yield* ready(page.id);
  });

const pauses = ["2 seconds", "5 seconds", "15 seconds", "30 seconds"] as const;

// Runs update on each connection to pico, and stops the one that runs when the connection ends. A failure is
// reported through progress, and the update tries again after a pause that grows to 30 seconds while the
// connection lasts, and on the next one.
export const follow = (options: UpdateOptions) =>
  Effect.gen(function* () {
    const { links } = yield* Connection;
    const attempt = (failures: number): ReturnType<typeof update> =>
      update(options).pipe(
        Effect.catch((reason) =>
          options
            .progress({ _tag: "Failed", reason })
            .pipe(
              Effect.andThen(
                Effect.sleep(pauses[Math.min(failures, pauses.length - 1)] ?? "30 seconds"),
              ),
              Effect.andThen(attempt(failures + 1)),
            ),
        ),
      );
    yield* Stream.runDrain(
      Stream.switchMap(
        Stream.tap(links, () => options.linked ?? Effect.void),
        (link) => (link._tag !== "Connected" ? Stream.empty : Stream.fromEffect(attempt(0))),
      ),
    );
  });

interface SwapOptions {
  readonly pages: Pages;
  readonly handover: Handover;
  readonly ready: Stream.Stream<string | null>;
  // Runs when swap has the first state of what is ready.
  readonly listening?: Effect.Effect<void>;
}

// Uses each page that is ready once the moment has come and what the page keeps is written. It needs no
// connection: a page that is ready waits for the moment also while pico is out of reach. A touch while the
// page writes what it keeps starts the wait again, and so does a write that took too long.
export const swap = ({ pages, handover, ready, listening }: SwapOptions) =>
  Stream.runDrain(
    Stream.switchMap(
      Stream.tap(ready, () => listening ?? Effect.void),
      (id) =>
        id === null
          ? Stream.empty
          : Stream.fromEffect(
              Effect.gen(function* () {
                while (true) {
                  yield* handover.moment;
                  if (!(yield* handover.kept)) {
                    yield* handover.change;
                    continue;
                  }
                  if (yield* handover.mayGo) break;
                }
                yield* pages.use(id);
              }).pipe(Effect.ignore),
            ),
    ),
  );
