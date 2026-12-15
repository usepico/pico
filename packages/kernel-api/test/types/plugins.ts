import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hook, Kernel, type Outcome, Plugin } from "@usepico/kernel-api";

const targetParts = {
  actions: {
    query: Action.query({
      description: "Answer with the text it was given.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
    record: Action.command({
      description: "Record an entry, such as a text or a call's outcome.",
      input: Schema.Struct({ entry: Schema.Json }),
      output: Schema.Struct({}),
    }),
    stream: Action.query({
      description: "Stream a fixed set of texts, then end.",
      stream: true,
      output: Schema.String,
    }),
  },
  hooks: {
    text: Hook.define({
      description: "Runs with a text; a handler may rewrite it.",
      value: Schema.String,
      onFailure: "skip",
    }),
  },
};

export const Declared = Plugin.api("test/declared", targetParts);
export const Undeclared = Plugin.api("test/undeclared", targetParts);

export const Caller = Plugin.api("test/caller", {
  actions: {
    command: Action.command({ description: "Answer with a text.", output: Schema.String }),
    stream: Action.query({ description: "Stream texts.", stream: true, output: Schema.String }),
  },
  hooks: {
    text: Hook.define({
      description: "Runs with a text; a handler may rewrite it.",
      value: Schema.String,
      onFailure: "skip",
    }),
    checked: Hook.define({
      description: "Runs with a text; a handler may rewrite it, and a handler that fails stops it.",
      value: Schema.String,
      onFailure: "fail",
    }),
  },
});

export const answersText = { run: () => Effect.succeed("text") };
export const streamsText = { run: () => Effect.succeed(Stream.make("text")) };
export const callerHandlers = { command: answersText, stream: streamsText };

export const recordsEntries = Effect.map(Ref.make<ReadonlyArray<Schema.Json>>([]), (entries) => ({
  run: ({ entry }: { readonly entry: Schema.Json }) =>
    Effect.as(
      Ref.update(entries, (all) => [...all, entry]),
      {},
    ),
}));

export const warnOnFailure = (name: string) => (outcome: Outcome) =>
  outcome._tag === "Failure"
    ? Effect.logWarning(`${name} ended ${outcome.code}: ${outcome.message}`)
    : Effect.void;

export const failOnFailure = (name: string) => (outcome: Outcome) =>
  outcome._tag === "Failure"
    ? Effect.fail(ActionFailed.failed(`${name} ended ${outcome.code}: ${outcome.message}`))
    : Effect.void;

export const recordOrFail = (entry: Schema.Json) =>
  Effect.flatMap(
    Kernel.call("test/declared/record", { entry }),
    failOnFailure("test/declared/record"),
  );

export const recordByName = (entry: Schema.Json) =>
  Effect.flatMap(
    Kernel.call("test/declared/record", { entry }),
    warnOnFailure("test/declared/record"),
  );
