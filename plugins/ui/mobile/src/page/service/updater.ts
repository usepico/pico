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
  // Ends once the page has written all it keeps on the device.
  readonly kept: Effect.Effect<void>;
}

const message = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

interface Options {
  readonly pages: Pages;
  readonly handover: Handover;
  readonly progress: (progress: Progress) => Effect.Effect<void>;
}

// Fetches the page pico runs with, file by file into the app, and uses it once it is whole and the moment has
// come. A file the app holds is not fetched again, so a fetch that was cut goes on where it stopped. Ends when
// pico has no other page than the shown one, and fails with why it could not.
export const update = ({ pages, handover, progress }: Options) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const page = yield* Effect.mapError(daemon.call(DaemonApi.actions.page, {}), message);
    const status = yield* pages.status;
    if (page.id === status.shown || page.id === status.refused?.id) return;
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
      { concurrency: 2, discard: true },
    );
    yield* pages.finish(page.id);
    yield* progress({ _tag: "Idle" });
    // A touch while the page writes what it keeps starts the wait again.
    do {
      yield* handover.moment;
      yield* handover.kept;
    } while (!(yield* handover.mayGo));
    yield* pages.use(page.id);
  });

// Runs update on each connection to pico, and stops the one that runs when the connection ends. A failure is
// reported through progress, and the next connection tries again.
export const follow = (options: Options) =>
  Effect.gen(function* () {
    const { links } = yield* Connection;
    yield* Stream.runDrain(
      Stream.switchMap(links, (link) =>
        link._tag !== "Connected"
          ? Stream.empty
          : Stream.fromEffect(
              update(options).pipe(
                Effect.catch((reason) => options.progress({ _tag: "Failed", reason })),
              ),
            ),
      ),
    );
  });
