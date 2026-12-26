import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export const Todo = Schema.Struct({ id: Schema.String, text: Schema.String });

export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.define({
      description: "Adds a todo with this text and answers how many todos there are now.",
      input: Schema.Struct({ text: Schema.NonEmptyString }),
      output: Schema.Int,
    }),
    watch: Action.define({
      description: "Answers every todo now and again after each add.",
      stream: true,
      output: Schema.Array(Todo),
    }),
    subscriptions: Action.define({
      description: "Answers how many acme/todo/watch subscriptions are open now.",
      output: Schema.Int,
    }),
  },
});
