import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { type HandlerServices, Lifecycle, type PluginId } from "@pico/plugin-api";
import { CallChain } from "./call-chain.ts";
import { CurrentRun } from "./open-run.ts";
import { withOwnServices } from "./own-services.ts";

type Work = Effect.Effect<void, unknown, HandlerServices>;

export interface Owner {
  readonly id: PluginId;
  readonly scope: Scope.Scope;
  readonly services: Context.Context<HandlerServices>;
}

export interface Works {
  readonly lifecycleFor: (owner: Owner) => Context.Context<Lifecycle>;
  readonly start: Effect.Effect<void>;
}

// forkIn never starts a work in a closed scope, and an Off plugin's scope is closed or never opened.
const run = (owner: Owner, work: Work) =>
  Effect.asVoid(
    Effect.forkIn(
      work.pipe(
        withOwnServices(owner.services),
        Effect.provideService(CallChain, undefined),
        Effect.provideService(CurrentRun, undefined),
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning(`an afterStartup work of ${owner.id} failed`, cause).pipe(
              Effect.annotateLogs({ plugin: owner.id }),
            ),
        ),
      ),
      owner.scope,
    ),
  );

export const works = (): Works => {
  const held: Array<{ readonly owner: Owner; readonly work: Work }> = [];
  let started = false;
  return {
    lifecycleFor: (owner) =>
      Context.make(
        Lifecycle,
        Lifecycle.of({
          afterStartup: (work) =>
            Effect.suspend(() => {
              if (started) return run(owner, work);
              held.push({ owner, work });
              return Effect.void;
            }),
        }),
      ),
    start: Effect.suspend(() => {
      started = true;
      return Effect.forEach(held.splice(0), ({ owner, work }) => run(owner, work), {
        discard: true,
      });
    }),
  };
};
