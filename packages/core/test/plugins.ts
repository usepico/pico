import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  Action,
  type ActionCallHandler,
  type ActionFailed,
  type Call,
  Decision,
  type HandlerOptions,
  Hooks,
  Plugin,
  PluginId,
  type Rule,
} from "@pico/plugin-api";

type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

export const plugin = (id: string) => ({ _tag: "Plugin", id: PluginId.make(id) }) as const;

const CallView = Schema.Struct({
  id: Schema.String,
  by: Schema.Json,
  root: Schema.Json,
  parent: Schema.optionalKey(Schema.String),
});
export type CallView = typeof CallView.Type;

export const viewOf = (call: Call): CallView => ({
  id: call.id,
  by: call.by,
  root: call.root,
  ...(call.parent === undefined ? {} : { parent: call.parent }),
});

export const Seen = Plugin.api("test/seen", {
  actions: {
    seen: Action.query({
      description: "Return the call as its handler sees it.",
      input: Schema.Struct({}),
      output: CallView,
    }),
  },
});

export const seen = Plugin.define(Seen, {
  setup: () => Effect.succeed({ seen: { run: (_input, call) => Effect.succeed(viewOf(call)) } }),
});

export const Echo = Plugin.api("test/echo", {
  actions: {
    echo: Action.command({
      description: "Return the text it got.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
});

export const echo = Plugin.define(Echo, {
  setup: () => Effect.succeed({ echo: { run: (input) => Effect.succeed(input) } }),
});

export const handlers = (
  api: ReturnType<typeof Plugin.api<string>>,
  registrations: ReadonlyArray<{
    readonly rule?: Rule;
    readonly handler: ActionCallHandler;
    readonly options?: HandlerOptions;
  }>,
  requires: Dependencies = [],
) =>
  Plugin.define(api, {
    requires,
    setup: () =>
      Effect.forEach(registrations, ({ rule, handler, options }) =>
        Hooks.actionCall.on(rule ?? { _tag: "Exists", target: "/action" }, handler, options),
      ),
  });

export const recording =
  (log: Ref.Ref<ReadonlyArray<string>>, tag: string): ActionCallHandler =>
  (_call, input) =>
    Effect.as(
      Ref.update(log, (tags) => [...tags, tag]),
      Decision.continue(input),
    );

export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.map(Effect.flip(effect), (error) => error.message);

export const settled = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, { onSuccess: () => "succeeded", onFailure: (error) => error.message });
