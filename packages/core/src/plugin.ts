import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type {
  ActionFailed,
  AnyAction,
  Call,
  Delegate,
  HandlerServices,
  PluginId,
  SetupServices,
} from "@pico/plugin-api";

interface Dependency {
  readonly id: PluginId;
}

export interface Definition {
  readonly api: {
    readonly id: PluginId;
    readonly actions: { readonly [key: string]: AnyAction };
  };
  readonly requires: ReadonlyArray<Dependency>;
  readonly optional: ReadonlyArray<Dependency>;
  readonly setup: (settings: never) => Effect.Effect<unknown, unknown, SetupServices | Scope.Scope>;
}

export interface Enabled {
  readonly definition: Definition;
  readonly settings: unknown;
  readonly yields: boolean;
}

export interface ActionHandler<R = HandlerServices> {
  readonly run: (input: unknown, call: Call) => Effect.Effect<unknown, ActionFailed, R>;
  readonly render?: (output: unknown) => string;
  readonly timeout?: (input: unknown) => Duration.Duration;
}

export interface StreamHandler {
  readonly run: (
    input: unknown,
    call: Call,
  ) => Stream.Stream<unknown, ActionFailed, HandlerServices>;
  readonly render?: never;
}

export type Bound =
  | {
      readonly action: AnyAction;
      readonly delegates: false;
      readonly stream: false;
      readonly handler: ActionHandler;
    }
  | {
      readonly action: AnyAction;
      readonly delegates: true;
      readonly stream: false;
      readonly handler: ActionHandler<HandlerServices | Delegate>;
    }
  | {
      readonly action: AnyAction;
      readonly delegates: false;
      readonly stream: true;
      readonly handler: StreamHandler;
    };

export interface Plugin {
  readonly id: PluginId;
  readonly actions: ReadonlyArray<AnyAction>;
  readonly requires: ReadonlyArray<PluginId>;
  readonly declared: ReadonlySet<PluginId>;
  readonly yields: boolean;
  readonly setup: Effect.Effect<ReadonlyArray<Bound>, unknown, SetupServices | Scope.Scope>;
}

export const enter = ({ definition, settings, yields }: Enabled): Plugin => {
  const { id, actions } = definition.api;
  const requires = definition.requires.map((dependency) => dependency.id);
  return {
    id,
    actions: Object.values(actions),
    requires,
    declared: new Set([id, ...requires, ...definition.optional.map((dependency) => dependency.id)]),
    yields,
    // The host decoded settings with this plugin's own schema, and Plugin.define typed setup's
    // result as one handler per action key, which needs Delegate only when its action delegates
    // and returns a Stream only when its action streams.
    setup: Effect.map(
      Effect.suspend(() => definition.setup(settings as never)),
      (handlers) =>
        Object.entries(actions).map(([key, action]): Bound => {
          const handler = (handlers as Readonly<Record<string, unknown>>)[key];
          if (action.stream)
            return { action, delegates: false, stream: true, handler: handler as StreamHandler };
          return action.delegates
            ? {
                action,
                delegates: true,
                stream: false,
                handler: handler as ActionHandler<HandlerServices | Delegate>,
              }
            : { action, delegates: false, stream: false, handler: handler as ActionHandler };
        }),
    ),
  };
};
