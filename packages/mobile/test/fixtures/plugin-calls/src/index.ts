import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Action, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";

const CallsApi = Plugin.api("acme/calls", {
  actions: {
    list: Action.query({
      description:
        "Answers the name of each action call and subscription the kernel let through since the daemon started, oldest first, leaving out acme/calls/list itself.",
      output: Schema.Array(Schema.String),
    }),
  },
});

export default Plugin.define(CallsApi, {
  setup: () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([]);
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) =>
          Effect.as(
            value.call.action === CallsApi.actions.list.name
              ? Effect.void
              : Ref.update(seen, (names) => [...names, value.call.action]),
            value,
          ),
        { stage: "extend" },
      );
      return { list: { run: () => Ref.get(seen) } };
    }),
});
