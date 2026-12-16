import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { TodoApi } from "./todo-api.ts";

export const TodoTidyApi = Plugin.api("acme/todo-tidy", {});

// Listening to a hook needs no requires: without acme/todo, the hook never runs.
export const todoTidy = Plugin.define(TodoTidyApi, {
  setup: () =>
    Hooks.on(
      TodoApi.hooks["before-add"],
      (text) => Effect.succeed(text.trim().replaceAll(/\s+/gu, " ")),
      { stage: "filter" },
    ),
});
