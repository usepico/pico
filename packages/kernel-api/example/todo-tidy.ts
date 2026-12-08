// This example typechecks in CI, but it cannot run until the kernel runtime lands.
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@pico/kernel-api";
import { TodoApi } from "./todo.ts";

export const TodoTidyApi = Plugin.api("acme/todo-tidy", {});

export const todoTidy = Plugin.define(TodoTidyApi, {
  requires: [TodoApi],
  setup: () =>
    Hooks.on(TodoApi.hooks["before-add"], (text) =>
      Effect.succeed(text.trim().replaceAll(/\s+/gu, " ")),
    ),
});
