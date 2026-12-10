// TODO(plugin-defined hooks, PR 4 in docs/kernel.md): Hooks.run is a defect until then, so
// acme/todo/add concludes failed and acme/todo/changes emits nothing.
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { Hooks, Plugin } from "@pico/kernel-api";
import { type Todo, TodoApi } from "./todo-api.ts";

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
