// This example typechecks in CI, but it cannot run until the kernel runtime lands.
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@pico/kernel-api";

export const Todo = Schema.Struct({ id: Schema.Int, text: Schema.String });
export type Todo = typeof Todo.Type;

export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo with the given text, and return the new todo's id.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.query({
      description: "List every todo, oldest first.",
      output: Schema.Array(Todo),
    }),
    changes: Action.query({
      description: "Each todo as it is added, starting with the next one.",
      stream: true,
      output: Todo,
    }),
  },
  hooks: {
    "before-add": Hook.define({
      description:
        "Runs with a new todo's text before the todo is stored. A handler may rewrite the text; the todo is stored with the text the last handler returns.",
      value: Schema.String,
    }),
  },
});
