// This example typechecks in CI, but it cannot run until the kernel runtime lands.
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
