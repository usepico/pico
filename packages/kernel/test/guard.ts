import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  type Actions,
  type HandlerOptions,
  type HandlerServices,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  type Uses,
} from "@pico/kernel-api";
import type { Enabled } from "@pico/kernel";
import { DriverApi, drive, forkOnStart } from "./drive.ts";
import { entry, type Lines } from "./plugins.ts";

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
    memo: Action.command({
      description: "Return the keys of the input.",
      input: Schema.Struct({ text: Schema.String, note: Schema.optionalKey(Schema.String) }),
      output: Schema.Array(Schema.String),
    }),
    echo: Action.command({
      description: "Return the data.",
      input: Schema.Struct({ data: Schema.Json }),
      output: Schema.Json,
    }),
    depth: Action.command({
      description: "Return how many arrays deep the data nests, following each first item.",
      input: Schema.Struct({ data: Schema.Json }),
      output: Schema.Finite,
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
        memo: { run: (input) => Effect.succeed(Object.keys(input)) },
        echo: { run: ({ data }) => Effect.succeed(data) },
        depth: {
          run: ({ data }) =>
            Effect.sync(() => {
              let depth = 0;
              for (let at: unknown = data; Array.isArray(at); at = at[0]) depth += 1;
              return depth;
            }),
        },
        repeat: {
          run: ({ text }) =>
            Stream.unwrap(
              Effect.as(
                Effect.sync(() => lines.push(`repeated ${text}`)),
                Stream.make(text, text),
              ),
            ),
        },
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

type Script<A> = Effect.Effect<
  A,
  never,
  Kernel | Actions | Uses<typeof KernelApi.name> | Uses<typeof ProbeApi.name>
>;

export const driven = <A>(plugins: ReadonlyArray<Enabled>, script: Script<A>) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A>();
    const driver = Plugin.define(DriverApi, {
      requires: [KernelApi, ProbeApi],
      setup: forkOnStart(Effect.flatMap(script, (result) => Deferred.succeed(done, result))),
    });
    return yield* drive([...plugins, entry(driver)], done);
  });

export const onNote =
  <R>(handle: (value: Checked, text: string) => Effect.Effect<Checked, unknown, R>) =>
  (value: Checked): Effect.Effect<Checked, unknown, R> => {
    const text = textOf(value);
    return value.call.action === ProbeApi.actions.note.name && text !== undefined
      ? handle(value, text)
      : Effect.succeed(value);
  };
