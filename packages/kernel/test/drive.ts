import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import type { Enabled } from "@usepico/kernel";
import {
  type HandlerServices,
  Hooks,
  type Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { booted } from "./boot.ts";

export const DriverApi = Plugin.api("test/driver", {});

export const forkOnStart =
  <R extends HandlerServices | Kernel | Uses<string>>(script: Effect.Effect<void, never, R>) =>
  () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(script, scope)), {
        stage: "extend",
      });
    });

export const drive = <A>(
  plugins: ReadonlyArray<Enabled>,
  done: Deferred.Deferred<A>,
): Effect.Effect<A> => Effect.scoped(Effect.andThen(booted(plugins), Deferred.await(done)));

export const outcomeOf = (done: Deferred.Deferred<Outcome>) =>
  Effect.flatMap(Deferred.isDone(done), (isDone): Effect.Effect<Outcome | "pending"> =>
    isDone ? Deferred.await(done) : Effect.succeed("pending"),
  );
