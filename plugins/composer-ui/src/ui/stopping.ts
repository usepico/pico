import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import { LoopApi } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, Entries } from "@usepico/ui/client";
import { failedText } from "./draft.ts";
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

// Answers once pico/loop/interrupt does. Idle is no problem: the run ended on its own.
export class StopRun extends Command.Service<StopRun>()("pico/composer-ui/StopRun", {
  args: { session: SessionId },
  success: Schema.Struct({ problem: Schema.NullOr(Schema.String) }),
}) {}

export const stopping = StopRun.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon.call(LoopApi.actions.interrupt, { session }).pipe(
          Effect.as({ problem: null }),
          Effect.catch((failed) =>
            Effect.succeed({ problem: `Stopping failed: ${failedText(failed)}` }),
          ),
        ),
  ),
);
