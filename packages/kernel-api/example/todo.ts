// This example typechecks in CI, but it cannot run until the kernel runtime lands.
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hook, Hooks, Plugin } from "@pico/kernel-api";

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

export const todo = Plugin.define(TodoApi, {
  setup: () =>
    Effect.gen(function* () {
      const todos = yield* Ref.make<ReadonlyArray<Todo>>([]);
      const added = yield* PubSub.unbounded<Todo>();
      return {
        add: {
          run: ({ text }) =>
            Effect.gen(function* () {
              const stored = yield* Hooks.run(TodoApi.hooks["before-add"], text);
              const todo = yield* Ref.modify(todos, (all) => {
                const next = { id: all.length + 1, text: stored };
                return [next, [...all, next]];
              });
              yield* PubSub.publish(added, todo);
              return { id: todo.id };
            }),
        },
        list: { run: () => Ref.get(todos) },
        changes: { run: () => Stream.fromPubSub(added) },
      };
    }),
});
