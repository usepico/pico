// This example typechecks in CI, but it cannot run until the kernel runtime lands.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Plugin } from "@pico/kernel-api";
import { TodoApi } from "./todo-api.ts";

export const TodoStatsApi = Plugin.api("acme/todo-stats", {
  actions: {
    count: Action.query({
      description: "Count the todos.",
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
});

export const todoStats = Plugin.define(TodoStatsApi, {
  // Without this line, the call to acme/todo/list below is a compile error.
  requires: [TodoApi],
  setup: () =>
    Effect.succeed({
      count: {
        run: (_input, call) =>
          Effect.map(Actions.call(TodoApi.actions.list, {}, { under: call }), (todos) => ({
            count: todos.length,
          })),
      },
    }),
});
