import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import { LoopApi } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, Drafts, Entries } from "@usepico/ui/client";
import { failedText } from "./draft.ts";
import { idsOf, type StopOf, stops } from "./drafts.ts";
import { openRun } from "./run.ts";

// The session's open run each time its entries change it, and null once they end.
export const WatchRun = Mount.makeStream(
  "pico/composer-ui/WatchRun",
  { args: { session: SessionId } },
  (_node, args, changes) =>
    Stream.concat(Stream.make(args), changes).pipe(
      Stream.map(({ session }) => session),
      Stream.changesWith((a, b) => a === b),
      Stream.switchMap((session) =>
        Stream.unwrap(Entries.useSync((entries) => entries.of(session))).pipe(
          Stream.map(openRun),
          Stream.changesWith((a, b) => a === b),
          Stream.catch(() => Stream.make(null)),
          Stream.map((run) => ({ session, run })),
        ),
      ),
    ),
);

interface Clickable {
  readonly addEventListener: (type: "click", listener: (event: { detail: number }) => void) => void;
  readonly removeEventListener: (
    type: "click",
    listener: (event: { detail: number }) => void,
  ) => void;
}

// The effect's click event has no detail, which is above 1 for the second click of a double click and 0
// for a key. A double click on Send must not go on to stop the run its first click started.
export const StopClicks = Mount.makeStream(
  "pico/composer-ui/StopClicks",
  { args: { run: Schema.NullOr(Seq) } },
  (node: Clickable, args, changes) =>
    Stream.callback<Seq>((clicks) =>
      Effect.gen(function* () {
        let run = args.run;
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            run = next.run;
          }),
        ).pipe(Effect.forkScoped);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const listener = ({ detail }: { detail: number }) => {
              if (detail <= 1 && run !== null) Queue.offerUnsafe(clicks, run);
            };
            node.addEventListener("click", listener);
            return listener;
          }),
          (listener) => Effect.sync(() => node.removeEventListener("click", listener)),
        );
      }),
    ),
);

// Whether pico is away, asked of pico/loop/model every 500 ms for as long as the element is on the page. Until
// pico has answered once it counts as connected, so that a click then fails with its reason.
export const WatchLink = Mount.makeStream(
  "pico/composer-ui/WatchLink",
  { args: { session: SessionId } },
  (_node, { session }) =>
    Stream.unwrap(
      Daemon.useSync((daemon) =>
        Stream.concat(
          Stream.make(false),
          Stream.fromEffect(
            daemon.call(LoopApi.actions.model, { session }).pipe(
              Effect.as(false),
              Effect.catch((failed) => Effect.succeed(failed._tag === "Offline")),
            ),
          ).pipe(Stream.repeat(Schedule.spaced("500 millis"))),
        ).pipe(Stream.changes),
      ),
    ),
);

// Answers once pico/loop/interrupt does, with the stop in the session's StopOf for every composer of it. Idle is no
// problem: the run ended on its own. A run already being stopped is not asked again.
export class StopRun extends Command.Service<StopRun>()("pico/composer-ui/StopRun", {
  args: { session: SessionId, run: Seq },
}) {}

export const stopping = StopRun.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const held = yield* Drafts;
    const registry = yield* AtomRegistry.AtomRegistry;
    return ({ session, run }) =>
      Effect.gen(function* () {
        const draft = yield* held.of(session);
        const set = (stop: StopOf) =>
          registry.update(stops, (all) => {
            const next = new Map(all);
            for (const id of idsOf(draft)) next.set(id, stop);
            return next;
          });
        const before = registry.get(stops).get(draft.session);
        if (before?.run === run && before.problem === null) return;
        set({ run, problem: null });
        yield* daemon
          .call(LoopApi.actions.interrupt, { session: draft.session })
          .pipe(
            Effect.catch((failed) =>
              Effect.sync(() => set({ run, problem: `Stopping failed: ${failedText(failed)}` })),
            ),
          );
      });
  }),
).pipe(Layer.provide(AtomRegistry.layer));
