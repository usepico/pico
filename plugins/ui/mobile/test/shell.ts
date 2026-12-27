import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { WhichPico } from "@usepico/ui-mobile/which-pico";

type Shell = Parameters<typeof WhichPico.layer>[0];

// The phone around the page: its keychain, which keeps what is written across launches, and the links it
// is opened with.
export const phoneShell = (readHomeFile: Shell["readHomeFile"] = Effect.undefined) =>
  Effect.gen(function* () {
    const links = yield* Queue.unbounded<string>();
    const reloads = yield* Queue.unbounded<void>();
    const installed = yield* Queue.unbounded<void>();
    const stored = yield* Queue.unbounded<void>();
    const leaving = yield* Queue.unbounded<void>();
    // What pageStatus answers, over the app that shows its own page and has no page from before.
    const status: { shown?: string; ready?: string; detour?: boolean } = {};
    const keychain = {
      saved: undefined as string | undefined,
      broken: undefined as string | undefined,
    };
    const guarded = <A>(use: () => A) =>
      Effect.suspend(() =>
        keychain.broken === undefined ? Effect.sync(use) : Effect.fail(keychain.broken),
      );
    const shell: Shell = {
      readHomeFile,
      readPairing: guarded(() => keychain.saved),
      writePairing: (text) =>
        guarded(() => {
          keychain.saved = text;
        }),
      deviceName: Effect.succeed("test phone"),
      scan: Effect.undefined,
      links: Stream.fromQueue(links),
      leaving: Stream.fromQueue(leaving),
      reload: Effect.asVoid(Queue.offer(reloads, undefined)),
      pages: {
        status: Effect.sync(() => ({
          shown: null,
          ready: null,
          refused: null,
          detour: false,
          ...status,
        })),
        begin: () => Effect.succeed([]),
        put: () => Effect.void,
        finish: () => Effect.succeed(true),
        offered: () => Effect.void,
        use: () => Effect.void,
        started: Effect.void,
        failed: () => Effect.void,
        showInstalled: Effect.asVoid(Queue.offer(installed, undefined)),
        showStored: Effect.asVoid(Queue.offer(stored, undefined)),
      },
    };
    return {
      shell,
      keychain,
      status,
      open: (link: string) => Queue.offer(links, link),
      // The app is about to replace the page with its own, for a link that opened it.
      leave: Queue.offer(leaving, undefined),
      reloaded: Queue.take(reloads),
      // Ends when the page asked the app for its own page.
      askedInstalled: Queue.take(installed),
      // Ends when the page asked the app to show the page it replaced.
      askedStored: Queue.take(stored),
    };
  });
