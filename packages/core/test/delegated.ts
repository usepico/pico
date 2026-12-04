import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { Action, Delegate, type Entry, Plugin } from "@pico/plugin-api";
import type { probe } from "./probe.ts";
import type { Answer as Delegated } from "./script.ts";
import { type Answer, models, scripted } from "./scripted.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

export const delegated = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap((entry) =>
    entry.kind === "action-result" && entry.data._tag === "Nested" ? [entry.data] : [],
  );

export const session = (answers: ReadonlyArray<Answer>, plugins: ReadonlyArray<Definition>) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return { provider, plugins: [provider.plugin, models(), ...plugins] };
  });

const Leaver = Plugin.api("test/leaver", {
  actions: {
    run: Action.command({
      description: "Start a call by name and return before it ends.",
      expose: "eager",
      delegates: true,
      timeout: Duration.minutes(1),
      input: Schema.Struct({ action: Schema.String }),
      output: Schema.Struct({}),
    }),
  },
});

export const leaver = (
  before: Effect.Effect<void>,
  after: Effect.Effect<void>,
  left: Deferred.Deferred<Delegated>,
) =>
  Plugin.define(Leaver, {
    setup: () =>
      Effect.succeed({
        run: {
          run: ({ action }) =>
            Effect.forkDetach(
              Effect.andThen(after, Delegate.call(action, {})).pipe(
                Effect.flatMap((answer) => Deferred.succeed(left, answer)),
              ),
              { startImmediately: true },
            ).pipe(Effect.andThen(before), Effect.as({})),
        },
      }),
  });

export const noting = (encoding: Effect.Effect<void>) => {
  const Note = Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (note) => Effect.succeed(note),
        encode: (note) => Effect.as(encoding, note),
      }),
    ),
  );
  const Notes = Plugin.api("test/notes", {
    actions: {
      print: Action.command({
        description: "Print a test page and say how it went.",
        expose: "eager",
        output: Schema.Struct({ note: Note }),
      }),
      read: Action.query({
        description: "Read the last note.",
        expose: "eager",
        output: Schema.Struct({ note: Note }),
      }),
    },
  });
  const printed = { run: () => Effect.succeed({ note: "printed" }) };
  return Plugin.define(Notes, {
    setup: () => Effect.succeed({ print: printed, read: printed }),
  });
};
