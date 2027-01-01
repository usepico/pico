import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { WhichPico } from "@usepico/ui-mobile/which-pico";

type Shell = Parameters<typeof WhichPico.layer>[0];

// The phone around the page of one host: the pairing it keeps for that host, which survives launches, and what the
// app is asked for.
export const phoneShell = (readHomeFile: Shell["readHomeFile"] = Effect.undefined) =>
  Effect.gen(function* () {
    const installed = yield* Queue.unbounded<boolean>();
    const leaving = yield* Queue.unbounded<void>();
    const hostNames = yield* Queue.unbounded<{
      readonly name: string;
      readonly hostId: string;
      readonly othersNeedYou?: number;
    }>();
    const opened = yield* Queue.unbounded<string>();
    // What the app answers atRoot with: whether it has a bar, and what the page said last.
    const bar = { has: true as boolean | "pending", root: [] as Array<boolean> };
    // What pageStatus answers, over the app that shows its own page and has no page from before.
    const status: { shown?: string; ready?: string } = {};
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
      leaving: Stream.fromQueue(leaving),
      host: Stream.fromQueue(hostNames),
      openSession: Stream.fromQueue(opened),
      pages: {
        status: Effect.sync(() => ({
          shown: null,
          ready: null,
          refused: null,
          ...status,
        })),
        begin: () => Effect.succeed([]),
        put: () => Effect.void,
        finish: () => Effect.succeed(true),
        offered: () => Effect.void,
        use: () => Effect.void,
        started: Effect.void,
        atRoot: (root) =>
          Effect.suspend(() => {
            bar.root.push(root);
            if (bar.has === "pending") return Effect.never;
            return bar.has ? Effect.succeed(true) : Effect.fail("no such method");
          }),
        failed: () => Effect.void,
        showInstalled: (pressed) => Effect.asVoid(Queue.offer(installed, pressed)),
      },
    };
    return {
      shell,
      keychain,
      status,
      bar,
      // The app tells the page what the user calls this host.
      named: (self: {
        readonly name: string;
        readonly hostId: string;
        readonly othersNeedYou?: number;
      }) => Queue.offer(hostNames, self),
      // The app asks the page to open a session of its host.
      open: (session: string) => Queue.offer(opened, session),
      // The app is about to put the page out of sight: it writes what it keeps, and then asks for the app's own page.
      leave: Queue.offer(leaving, undefined),
      // Ends when the page called showInstalledPage, and answers its pressed mark: true when the page asks for the app's own page, false when it only answers an event of leaving.
      askedInstalled: Queue.take(installed),
    };
  });
