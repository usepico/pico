// This example typechecks in CI, but it cannot run until the kernel runtime lands.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Kernel, KernelApi, Outcome, Plugin } from "@pico/kernel-api";

export const DispatchApi = Plugin.api("acme/dispatch", {
  actions: {
    call: Action.command({
      description:
        'Call the action named `action`, such as "acme/todo/add", with `input`, and return its outcome.',
      input: Schema.Struct({ action: Schema.String, input: Schema.Json }),
      output: Outcome,
    }),
  },
});

export const dispatch = Plugin.define(DispatchApi, {
  // Calling by name takes the kernel's own plugin in requires.
  requires: [KernelApi],
  setup: () =>
    Effect.succeed({
      call: { run: ({ action, input }, call) => Kernel.call(action, input, { under: call }) },
    }),
});
