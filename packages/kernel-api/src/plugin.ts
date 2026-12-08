import type * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { ActionDef, ActionKind, AnyAction, Handler, UnboundAction } from "./action.ts";
import type { HookDef, UnboundHook } from "./hooks.ts";
import { EmptyObject } from "./empty-object.ts";
import { ActionName, kernelId, type KernelId, PluginId } from "./ids.ts";
import type { Kernel } from "./kernel.ts";
import { type Checked, type Invalid, type IsKebab, type IsPluginId, Kebab } from "./names.ts";
import type { SetupServices } from "./setup-services.ts";
import type { Uses } from "./uses.ts";

interface AnyPluginApi {
  readonly id: PluginId;
  readonly actions: { readonly [key: string]: AnyAction };
  readonly hooks: { readonly [key: string]: HookDef<unknown> };
}

type BindAction<U, Id extends string, K extends string> =
  U extends UnboundAction<infer Kind extends ActionKind, infer S>
    ? ActionDef<`${Id}/${K}`, Id, Kind, S>
    : never;

type KeyCheck<R> = [IsUnion<R>] extends [true]
  ? Invalid<"one map, not a choice between maps">
  : [keyof R] extends [never]
    ? unknown
    : {} extends Record<keyof R, 1>
      ? Invalid<"a map whose keys are known at compile time">
      : {
          readonly [K in keyof R]: K extends string
            ? Checked<K, IsKebab<K>, "a key in lowercase kebab">
            : never;
        };

type SharedKeyCheck<A, H> = {
  readonly [K in keyof A & keyof H]: Invalid<"a key no action of the plugin has">;
};

type KnownId<Id extends string> = {} extends Record<Id, 1> ? string : Id;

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
  { readonly [K in keyof A & string]: BindAction<A[K], Id, K> },
  {
    readonly [K in keyof H & string]: H[K] extends UnboundHook<infer V>
      ? HookDef<V, `${Id}/${K}`>
      : never;
  }
>;

const keywordsOf = (root: object): string => {
  const keywords = Object.entries(root).map(([keyword, value]) =>
    typeof value === "object" && value !== null
      ? `"${keyword}"`
      : `"${keyword}": ${Formatter.format(value)}`,
  );
  return keywords.length === 0 ? "no keywords" : keywords.join(", ");
};

const bindAction = (plugin: PluginId, key: string, { kind, spec }: UnboundAction): AnyAction => {
  const name = ActionName.make(`${plugin}/${key}`);
  if ("name" in spec)
    throw new Error(`${name}: the spec sets "name", but an action is named <plugin id>/<key>`);
  const input = spec.input ?? EmptyObject;
  const root = Schema.toJsonSchemaDocument(input, { onExcessProperty: "error" }).schema;
  if (root.type !== "object") {
    throw new Error(
      `${name}: its input must have "type": "object" at its JSON Schema root, but the root has ${keywordsOf(root)}`,
    );
  }
  return {
    name,
    plugin,
    kind,
    description: spec.description,
    input,
    output: spec.output,
    timeout: spec.timeout,
    stream: spec.stream ?? false,
  };
};

type Granted<Allowed extends string> =
  | Uses<Allowed>
  | ([Extract<Allowed, KernelId>] extends [never] ? never : Kernel);

type Handlers<Api extends AnyPluginApi, Allowed extends string> = {
  readonly [K in keyof Api["actions"]]: Handler<Api["actions"][K], Granted<Allowed>>;
};

type SetupResult<
  Api extends AnyPluginApi,
  Allowed extends string,
> = keyof Api["actions"] extends never ? unknown : Handlers<Api, Allowed>;

type MemberKeys<T> = T extends object ? keyof T : never;

type ExtraCheck<Api extends AnyPluginApi, Result> = [
  Exclude<MemberKeys<Result>, keyof Api["actions"]>,
] extends [never]
  ? unknown
  : {
      readonly [
        K in Exclude<MemberKeys<Result>, keyof Api["actions"]>
      ]: Invalid<"no action has this key">;
    };

type HandlerFields<Result, K extends PropertyKey> = Result extends { readonly [P in K]: infer H }
  ? MemberKeys<H>
  : never;

type HandlerCheck<Api extends AnyPluginApi, Result> = [keyof Api["actions"]] extends [never]
  ? unknown
  : {
      readonly [K in keyof Api["actions"]]?: {
        readonly [
          F in Exclude<HandlerFields<Result, K>, "run" | "timeout">
        ]: Invalid<"not a field of a handler">;
      };
    };

type SettingsCodec = Schema.Codec<unknown, unknown>;
type Requires = ReadonlyArray<AnyPluginApi>;
type IsUnion<T, U = T> = true extends (T extends unknown ? ([U] extends [T] ? false : true) : never)
  ? true
  : false;
type IsKnownId<Id> = PluginId extends Id ? false : [IsUnion<Id>] extends [false] ? true : false;

type ApiCheck<Api extends AnyPluginApi> =
  IsKnownId<Api["id"]> extends true
    ? [Api["id"]] extends [KernelId]
      ? { readonly id: Invalid<"an id other than pico/kernel, which the kernel holds"> }
      : unknown
    : { readonly id: Invalid<'one plugin id known at compile time, such as "acme/todo"'> };

type RequiresCheck<Req extends Requires> = number extends Req["length"]
  ? Invalid<"a tuple of plugin APIs, such as [TodoApi]">
  : [IsUnion<Req>] extends [true]
    ? Invalid<"one tuple of plugin APIs, not a choice between tuples">
    : {
        readonly [I in keyof Req]: Req[I] extends { readonly id: infer Id }
          ? IsKnownId<Id> extends true
            ? unknown
            : Invalid<"a plugin API whose id is one plugin id known at compile time">
          : unknown;
      };

type AllowedOf<Api extends AnyPluginApi, Req extends Requires> = Api["id"] | Req[number]["id"];

interface DefineOptions<
  Settings extends SettingsCodec,
  Req extends Requires,
  Allowed extends string,
  Result,
> {
  readonly defaultEnabled?: boolean;
  readonly settings?: Settings;
  readonly requires?: Req & RequiresCheck<Req>;
  readonly optional?: never;
  readonly setup: (
    settings: Settings["Type"],
  ) => Effect.Effect<Result, unknown, SetupServices | Scope.Scope | Uses<Allowed>>;
}

interface PluginDefinition<
  Api extends AnyPluginApi,
  Settings extends SettingsCodec,
  Req extends Requires,
> {
  readonly api: Api;
  readonly defaultEnabled: boolean;
  readonly settings: Settings | undefined;
  readonly requires: Req | readonly [];
  readonly setup: DefineOptions<
    Settings,
    Req,
    AllowedOf<Api, Req>,
    SetupResult<Api, AllowedOf<Api, Req>>
  >["setup"];
}

export const Plugin = {
  api: <
    const Id extends string,
    const A extends Readonly<Record<string, UnboundAction>> = {},
    const H extends Readonly<Record<string, UnboundHook<unknown>>> = {},
  >(
    id: Id & Checked<Id, IsPluginId<Id>, "a plugin id, <scope>/<name> in lowercase kebab">,
    parts: {
      readonly actions?: A & KeyCheck<A>;
      readonly hooks?: H & KeyCheck<H> & SharedKeyCheck<NoInfer<A>, NoInfer<H>>;
    },
  ): ApiOf<KnownId<Id>, A, H> => {
    const plugin = Schema.decodeSync(PluginId)(id);
    const actions: Readonly<Record<string, UnboundAction>> = parts.actions ?? {};
    const hooks: Readonly<Record<string, UnboundHook<unknown>>> = parts.hooks ?? {};
    const shared = Object.keys(hooks).find((key) => Object.hasOwn(actions, key));
    if (shared !== undefined)
      throw new Error(
        `${plugin}/${shared}: an action and a hook have this name; give them different keys`,
      );
    const api: AnyPluginApi = {
      id: plugin,
      actions: Object.fromEntries(
        Object.entries(actions).map(([key, unbound]) => [
          key,
          bindAction(plugin, Schema.decodeSync(Kebab)(key), unbound),
        ]),
      ),
      hooks: Object.fromEntries(
        Object.entries(hooks).map(([key, { description, value }]) => [
          key,
          { name: `${plugin}/${Schema.decodeSync(Kebab)(key)}`, plugin, description, value },
        ]),
      ),
    };
    return api as ApiOf<KnownId<Id>, A, H>;
  },
  define: <
    Api extends AnyPluginApi,
    Settings extends SettingsCodec = Schema.Struct<{}>,
    const Req extends Requires = readonly [],
    Result extends SetupResult<Api, AllowedOf<Api, Req>> = SetupResult<Api, AllowedOf<Api, Req>>,
  >(
    api: Api & ApiCheck<Api>,
    options: DefineOptions<
      Settings,
      Req,
      AllowedOf<Api, Req>,
      Result & ExtraCheck<Api, Result> & HandlerCheck<Api, Result>
    >,
  ): PluginDefinition<Api, Settings, Req> => {
    if (api.id === kernelId)
      throw new Error(`${kernelId} is the kernel's own plugin id; no plugin can define it`);
    return {
      api,
      defaultEnabled: options.defaultEnabled ?? true,
      settings: options.settings,
      requires: options.requires ?? [],
      setup: options.setup,
    };
  },
};
