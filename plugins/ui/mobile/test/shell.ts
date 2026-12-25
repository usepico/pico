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
      reload: Effect.asVoid(Queue.offer(reloads, undefined)),
    };
    return {
      shell,
      keychain,
      open: (link: string) => Queue.offer(links, link),
      reloaded: Queue.take(reloads),
    };
  });
