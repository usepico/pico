import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  type HandlerOptions,
  type HandlerServices,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  type Uses,
} from "@pico/kernel-api";
import type { Lines } from "./plugins.ts";

export type Checked = (typeof KernelApi.hooks)["action-call"]["value"]["Type"];

export const GuardA = Plugin.api("test/guard-a", {});
export const GuardB = Plugin.api("test/guard-b", {});

export const onActionCall =
  <R extends HandlerServices | Kernel | Uses<string>>(
    handler: (value: Checked) => Effect.Effect<Checked, unknown, R>,
    options?: HandlerOptions,
  ) =>
  () =>
    Hooks.on(KernelApi.hooks["action-call"], handler, options);

export const ProbeApi = Plugin.api("test/probe", {
  actions: {
    note: Action.command({
      description: "Note the text, and return it.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
    relay: Action.command({
      description: "Call note with the text from the handler's fiber, and return its outcome.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Json,
    }),
    spawn: Action.command({
      description:
        "Call note with the text wait from another fiber under this call, and return once entered is done.",
      output: Schema.String,
    }),
    repeat: Action.query({
      description: "Stream the text twice.",
      stream: true,
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
  },
});

export interface Spawned {
  readonly entered: Deferred.Deferred<void>;
  readonly child: Deferred.Deferred<Outcome>;
}

export const probe = (
  lines: Lines,
  { entered, child }: Spawned = {
    entered: Deferred.makeUnsafe(),
    child: Deferred.makeUnsafe(),
  },
  setup: Effect.Effect<void, never, Hooks> = Effect.void,
) =>
  Plugin.define(ProbeApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.as(setup, {
        note: {
          run: ({ text }) =>
            Effect.as(
              Effect.sync(() => lines.push(`noted ${text}`)),
              text,
            ),
        },
        relay: { run: ({ text }) => Kernel.call(ProbeApi.actions.note.name, { text }) },
        spawn: {
          run: (_input, call) =>
            Effect.gen(function* () {
              yield* Effect.forkDetach(
                Effect.flatMap(
                  Kernel.call(ProbeApi.actions.note.name, { text: "wait" }, { under: call }),
                  (outcome) => Deferred.succeed(child, outcome),
                ),
              );
              yield* Deferred.await(entered);
              return "spawned";
            }),
        },
        repeat: { run: ({ text }) => Stream.make(text, text) },
      }),
  });

export const textOf = ({ decision }: Checked): string | undefined =>
  decision._tag === "Continue" &&
  typeof decision.input === "object" &&
  decision.input !== null &&
  "text" in decision.input &&
  typeof decision.input.text === "string"
    ? decision.input.text
    : undefined;
