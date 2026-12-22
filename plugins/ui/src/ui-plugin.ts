import type * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import { PluginName } from "@usepico/kernel-api";
import type { Daemon } from "./daemon.ts";
import { bind, type Handler, type Hook, type Spec } from "./hook.ts";
import type { Layout } from "./layout.ts";
import { Loaded } from "./loaded.ts";

export { type Contributions, Loaded } from "./loaded.ts";

const TypeId = "~pico/ui/UiPlugin";

// Feature.Any takes no Feature whose props are required, which a plugin's Features may have.
export type Contract = Pick<Feature.Any, typeof Feature.TypeId | "props">;

type Bound<Hooks> = {
  readonly [K in keyof Hooks]: Hooks[K] extends Spec<infer A> ? Hook<A> : never;
};

export interface Api<
  Name extends string = string,
  Features extends ReadonlyArray<Contract> = ReadonlyArray<Contract>,
  Hooks = unknown,
> {
  readonly name: Name;
  readonly features: Features;
  readonly hooks: Bound<Hooks>;
}

export type Services = Daemon | Layout | Loaded;

type FeatureIds<A extends Api> = A["features"][number] extends infer F
  ? F extends Context.Key<infer I, infer _>
    ? I
    : never
  : never;

type FeaturesOf<A extends Api> = [FeatureIds<A>] extends [never]
  ? { readonly features?: Layer.Layer<never, never, Services> }
  : { readonly features: Layer.Layer<FeatureIds<A>, never, Services> };

// tabs are the Features the + menu offers, so each must open with no props; other Features open
// only through Layout.open.
export type Implementation<A extends Api> = FeaturesOf<A> & {
  readonly tabs?: ReadonlyArray<Feature.Any>;
  readonly hooks?: ReadonlyArray<Handler>;
};

export interface Defined<A extends Api = Api> {
  readonly [TypeId]: typeof TypeId;
  readonly api: A;
  readonly features: Layer.Layer<never, never, Services>;
  readonly tabs: ReadonlyArray<Feature.Any>;
  readonly hooks: ReadonlyArray<Handler>;
}

export const api = <
  const Name extends string,
  const Features extends ReadonlyArray<Contract> = readonly [],
  const Hooks extends Readonly<Record<string, Pick<Spec<never>, "description" | "onFailure">>> = {},
>(
  name: Name,
  spec: { readonly features?: Features; readonly hooks?: Hooks },
): Api<Name, Features, Hooks> => {
  const plugin = PluginName.make(name);
  return {
    name,
    features: spec.features ?? ([] as unknown as Features),
    hooks: Object.fromEntries(
      // Each spec is a UiHook.define's, which the constraint narrows to the fields it can check.
      Object.entries(spec.hooks ?? {}).map(([key, hook]) => [
        key,
        bind(plugin, key, hook as Spec<unknown>),
      ]),
    ) as Bound<Hooks>,
  };
};

export const define = <A extends Api>(api: A, implementation: Implementation<A>): Defined<A> => ({
  [TypeId]: TypeId,
  api,
  features: implementation.features ?? Layer.empty,
  tabs: implementation.tabs ?? [],
  hooks: implementation.hooks ?? [],
});

export const isDefined = (u: unknown): u is Defined => Predicate.hasProperty(u, TypeId);

// The names of the Features the window's UI plugins provide now, and again each time the plugins
// change. Feature.render fails its caller when nothing provides the Feature, so a caller that
// names Features no plugin may provide checks here first.
export const provided = Loaded.useSync((loaded) =>
  Stream.map(loaded.changes, ({ features }) => features),
);
