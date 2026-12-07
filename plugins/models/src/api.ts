import { restoreProcessEnv } from "./process-env.ts";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Message, ModelRef, Plugin, Usage } from "@pico/plugin-api";
import { parseModelName } from "./model-name.ts";

restoreProcessEnv();

const ModelChoice = Schema.String.check(
  Schema.makeFilter((text) => {
    if (!text.includes("/")) return undefined;
    const parsed = parseModelName(text);
    return typeof parsed === "string" ? parsed : undefined;
  }),
);

export const Models = Plugin.api("pico/models", {
  actions: {
    complete: Action.command({
      description:
        'Ask a model once, outside any session, and answer its text and the model that wrote it. `model` is provider/model#effort, or a role from [plugins."pico/models".roles]; a role that is not set there means main.',
      expose: "never",
      timeout: Duration.minutes(10),
      input: Schema.Struct({
        model: ModelChoice,
        system: Schema.optionalKey(Schema.String),
        messages: Schema.optionalKey(Schema.Array(Message)),
        prompt: Schema.String,
      }),
      output: Schema.Struct({ text: Schema.String, model: ModelRef, usage: Usage }),
    }),
    select: Action.command({
      description:
        'Choose the model for the session\'s later model calls: provider/model#effort, or a role from [plugins."pico/models".roles]; a role that is not set there means main. Answers the model it chose.',
      expose: "never",
      session: true,
      input: Schema.Struct({ model: ModelChoice }),
      output: ModelRef,
    }),
  },
});
