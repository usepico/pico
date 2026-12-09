import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hook, Plugin } from "@pico/kernel-api";

const targetParts = {
  actions: {
    query: Action.query({
      description: "Answer with the text it was given.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
    record: Action.command({
      description: "Record a text.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({}),
    }),
    stream: Action.query({ description: "Stream texts.", stream: true, output: Schema.String }),
  },
  hooks: {
    text: Hook.define({
      description: "Runs with a text; a handler may rewrite it.",
      value: Schema.String,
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
    }),
  },
});

export const answersText = { run: () => Effect.succeed("text") };
export const streamsText = { run: () => Stream.make("text") };
export const recordsText = { run: () => Effect.succeed({}) };
export const callerHandlers = { command: answersText, stream: streamsText };
