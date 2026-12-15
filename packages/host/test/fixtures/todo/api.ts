import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";

export const Todo = Schema.Struct({ title: Schema.String });

export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo.",
      timeout: Duration.seconds(5),
      input: Todo,
      output: Schema.Struct({ count: Schema.Int }),
    }),
    list: Action.query({
      description: "List the todos and the limit the plugin was set up with.",
      output: Schema.Struct({
        titles: Schema.Array(Schema.String),
        limit: Schema.NullOr(Schema.Int),
      }),
    }),
    count: Action.query({
      description: "Count from 1 to n.",
      stream: true,
      input: Schema.Struct({ n: Schema.FiniteFromString }),
      output: Schema.Int,
    }),
  },
  hooks: {
    added: Hook.define({
      description: "Runs after each add with the todo added.",
      value: Todo,
      onFailure: "skip",
    }),
  },
});
