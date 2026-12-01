import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { ActionDef, ActionKind, AnyAction, Field, Handler, UnboundAction } from "./action.ts";
import { ActionName, PluginId } from "./ids.ts";
import {
  type Checked,
  type Invalid,
  type IsKebab,
  type IsPluginId,
  Kebab,
  kebab,
} from "./names.ts";
import type { HandlerServices } from "./services.ts";

export interface HookDef<A, Name extends string = string> {
  readonly name: Name;
  readonly plugin: PluginId;
  readonly schema: Schema.Codec<A, unknown>;
}

interface UnboundHook<A> {
  readonly schema: Schema.Codec<A, unknown>;
}

export const Hook = {
  define: <A>(schema: Schema.Codec<A, unknown>): UnboundHook<A> => ({ schema }),
};

interface AnyPluginApi {
  readonly id: PluginId;
  readonly actions: { readonly [key: string]: AnyAction };
  readonly hooks: { readonly [key: string]: HookDef<unknown> };
}

type NameOf<Id extends string> = Id extends `${string}/${infer Name}` ? Name : string;

type BindAction<U, Prefix extends string, K extends string> =
  U extends UnboundAction<infer Kind extends ActionKind, infer S>
    ? ActionDef<Field<S, "name", `${Prefix}_${K}`>, Kind, S>
    : never;

type KeyCheck<R> = {
  readonly [K in keyof R]: K extends string
    ? Checked<K, IsKebab<K>, "a key in lowercase kebab">
    : never;
};

interface PluginApi<
  Id extends string,
  Actions extends AnyPluginApi["actions"],
  Hooks extends AnyPluginApi["hooks"],
> extends AnyPluginApi {
  readonly id: Id & PluginId;
  readonly actions: Actions;
  readonly hooks: Hooks;
}

type ApiOf<
  Id extends string,
  A extends Readonly<Record<string, UnboundAction>>,
  H extends Readonly<Record<string, UnboundHook<unknown>>>,
> = PluginApi<
  Id,
  { readonly [K in keyof A & string]: BindAction<A[K], NameOf<Id>, K> },
  {
    readonly [K in keyof H & string]: H[K] extends UnboundHook<infer V>
      ? HookDef<V, `${NameOf<Id>}.${K}`>
      : never;
  }
>;

const DefinedActionName = ActionName.check(
  Schema.isPattern(new RegExp(`^${kebab}(?:_${kebab})?$`), {
    expected: "an action name, <kebab> or <kebab>_<kebab>",
  }),
);

const bindAction = (
  plugin: PluginId,
  prefix: string,
  key: string,
  { kind, spec }: UnboundAction,
): AnyAction => {
  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}_${key}`);
  const replaySafe = spec.replaySafe ?? false;
  const delegates = spec.delegates ?? false;
  if (replaySafe && delegates) {
    throw new Error(`${name}: a command that delegates is not replaySafe`);
  }
  return {
    name,
    plugin,
    kind,
    description: spec.description,
    expose: spec.expose ?? "deferred",
    session: spec.session ?? false,
    input: spec.input,
    output: spec.output,
    timeout: spec.timeout,
    replaySafe,
    delegates,
  };
};

type Handlers<Api extends AnyPluginApi> = {
  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K]>;
};

type SetupResult<Api extends AnyPluginApi> = keyof Api["actions"] extends never
  ? unknown
  : Handlers<Api>;

type MemberKeys<T> = T extends unknown ? keyof T : never;

type ExtraCheck<Api extends AnyPluginApi, Result> = keyof Api["actions"] extends never
  ? unknown
  : {
      readonly [
        K in Exclude<MemberKeys<Result>, keyof Api["actions"]>
      ]: Invalid<"no action has this key">;
    };

type SettingsCodec = Schema.Codec<unknown, unknown>;

interface DefineOptions<Settings extends SettingsCodec, Result> {
  readonly settings?: Settings;
  readonly requires?: ReadonlyArray<AnyPluginApi>;
  readonly optional?: ReadonlyArray<AnyPluginApi>;
  readonly setup: (
    settings: Settings["Type"],
  ) => Effect.Effect<Result, unknown, HandlerServices | Scope.Scope>;
}

interface PluginDefinition<Api extends AnyPluginApi, Settings extends SettingsCodec> {
  readonly api: Api;
  readonly settings: Settings | undefined;
  readonly requires: ReadonlyArray<AnyPluginApi>;
  readonly optional: ReadonlyArray<AnyPluginApi>;
  readonly setup: DefineOptions<Settings, SetupResult<Api>>["setup"];
}

export const Plugin = {
  api: <
    const Id extends string,
    const A extends Readonly<Record<string, UnboundAction>> = {},
    const H extends Readonly<Record<string, UnboundHook<unknown>>> = {},
  >(
    id: Id & Checked<Id, IsPluginId<Id>, "a plugin id, <scope>/<name> in lowercase kebab">,
    parts: { readonly actions?: A & KeyCheck<A>; readonly hooks?: H & KeyCheck<H> },
  ): ApiOf<Id, A, H> => {
    const plugin = Schema.decodeSync(PluginId)(id);
    const prefix = plugin.slice(plugin.indexOf("/") + 1);
    const actions: Readonly<Record<string, UnboundAction>> = parts.actions ?? {};
    const hooks: Readonly<Record<string, UnboundHook<unknown>>> = parts.hooks ?? {};
    const api: AnyPluginApi = {
      id: plugin,
      actions: Object.fromEntries(
        Object.entries(actions).map(([key, unbound]) => [
          key,
          bindAction(plugin, prefix, Schema.decodeSync(Kebab)(key), unbound),
        ]),
      ),
      hooks: Object.fromEntries(
        Object.entries(hooks).map(([key, { schema }]) => [
          key,
          { name: `${prefix}.${Schema.decodeSync(Kebab)(key)}`, plugin, schema },
        ]),
      ),
    };
    return api as ApiOf<Id, A, H>;
  },
  define: <
    Api extends AnyPluginApi,
    Settings extends SettingsCodec = Schema.Struct<{}>,
    Result extends SetupResult<Api> = SetupResult<Api>,
  >(
    api: Api,
    options: DefineOptions<Settings, Result & ExtraCheck<Api, Result>>,
  ): PluginDefinition<Api, Settings> => ({
    api,
    settings: options.settings,
    requires: options.requires ?? [],
    optional: options.optional ?? [],
    setup: options.setup,
  }),
};
