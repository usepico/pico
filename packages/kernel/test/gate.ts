import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  Action,
  CallId,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { textOf } from "./guard.ts";
import type { Lines } from "./plugins.ts";

export interface Gate {
  readonly lines: Lines;
  readonly entered: Deferred.Deferred<void>;
  readonly opened: Deferred.Deferred<void>;
  readonly interrupted: Deferred.Deferred<void>;
  readonly child: Deferred.Deferred<Outcome>;
  readonly stubborn: boolean;
  readonly place: "decode" | "handler";
}

const gatedBy = (stubborn: boolean, place: Gate["place"] = "decode") =>
  Effect.all({
    lines: Effect.sync((): Lines => []),
    entered: Deferred.make<void>(),
    opened: Deferred.make<void>(),
    interrupted: Deferred.make<void>(),
    child: Deferred.make<Outcome>(),
    stubborn: Effect.succeed(stubborn),
    place: Effect.succeed(place),
  });

export const gated = gatedBy(false);

export const stubbornlyGated = gatedBy(true);

export const gatedInHandler = gatedBy(false, "handler");

const waitFor = ({ lines, entered, opened, interrupted, stubborn, place }: Gate) => {
  const wait = Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(opened));
  return stubborn
    ? Effect.uninterruptible(
        Effect.andThen(
          wait,
          Effect.sync(() => lines.push(`${place} ended`)),
        ),
      )
    : wait.pipe(
        Effect.onInterrupt(() =>
          Effect.andThen(
            Effect.sync(() => lines.push(`${place} interrupted`)),
            Deferred.succeed(interrupted, undefined),
          ),
        ),
      );
};

const slow = (gate: Gate) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (text) =>
          text === "wait" && gate.place === "decode"
            ? Effect.as(waitFor(gate), text)
            : Effect.succeed(text),
        encode: (text) => Effect.succeed(text),
      }),
    ),
  );

const gateApi = (gate: Gate) =>
  Plugin.api("test/gate", {
    actions: {
      take: Action.command({
        description:
          "Return the text; the text wait waits until the gate opens, in its decoding or, for a gate in a handler, in the action-call handler of test/gate-guard, without interruption when the gate is stubborn.",
        input: Schema.Struct({ text: slow(gate) }),
        output: Schema.String,
      }),
      watch: Action.query({
        description: "Stream the text; decoding the text wait waits until the gate opens.",
        stream: true,
        input: Schema.Struct({ text: slow(gate) }),
        output: Schema.String,
      }),
      spawn: Action.command({
        description:
          "Start take with the text wait and the id kid from a fiber in the plugin's scope, and return once it waits at the gate.",
        output: Schema.String,
      }),
    },
  });

const GateGuardApi = Plugin.api("test/gate-guard", {});

export const gate = (seen: Gate) => {
  const GateApi = gateApi(seen);
  const take = GateApi.actions.take.name;
  const definition = Plugin.define(GateApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        return {
          take: { run: ({ text }) => Effect.succeed(text) },
          watch: { run: ({ text }) => Effect.succeed(Stream.make(text)) },
          spawn: {
            run: () =>
              Effect.gen(function* () {
                yield* Effect.forkIn(
                  Effect.flatMap(
                    Kernel.call(take, { text: "wait" }, { id: CallId.make("kid") }),
                    (outcome) => Deferred.succeed(seen.child, outcome),
                  ),
                  scope,
                );
                yield* Deferred.await(seen.entered);
                return "spawned";
              }),
          },
        };
      }),
  });
  const guard = Plugin.define(GateGuardApi, {
    setup: () =>
      seen.place === "handler"
        ? Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              value.call.action === take && textOf(value) === "wait"
                ? Effect.as(waitFor(seen), value)
                : Effect.succeed(value),
            { stage: "extend" },
          )
        : Effect.void,
  });
  return { GateApi, definition, guard };
};
