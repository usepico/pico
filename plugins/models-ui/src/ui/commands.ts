import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Command from "effect/ui/Command";
import { LoopApi } from "@usepico/loop/api";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, Drafts } from "@usepico/ui/client";
import { ReadyModels } from "../ready-models.ts";

export class Reread extends Command.Service<Reread>()("pico/models-ui/Reread", {
  invalidates: () => [ReadyModels],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export class Switch extends Command.Service<Switch>()("pico/models-ui/Switch", {
  args: { session: SessionId, model: ModelRef },
  success: Schema.Void,
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const drafts = yield* Drafts;
      const turns = new Map<SessionId, Semaphore.Semaphore>();
      const turnOf = (session: SessionId) => {
        const turn = turns.get(session) ?? Semaphore.makeUnsafe(1);
        turns.set(session, turn);
        return turn;
      };
      return ({ session, model }) => {
        const set = daemon.call(LoopApi.actions["set-model"], { session, model }).pipe(
          Effect.mapError((failed) =>
            failed._tag === "Offline" ? "pico is not connected" : failed.message,
          ),
          Effect.flatMap((answer) =>
            answer._tag === "NoSession" ? Effect.fail(`no session ${session}`) : Effect.void,
          ),
        );
        // The start may go at any time, and pico has the session from then on.
        const choose = Effect.gen(function* () {
          const { start } = yield* drafts.update(session, (draft) =>
            draft.start === null ? draft : { ...draft, start: { ...draft.start, model } },
          );
          if (start === null) yield* set;
          yield* drafts.chose(model);
        });
        return turnOf(session)
          .withPermit(choose)
          .pipe(Effect.forkDetach({ startImmediately: true }), Effect.flatMap(Fiber.join));
      };
    }),
  );
}
