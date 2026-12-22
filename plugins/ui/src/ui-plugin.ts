import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as Feature from "effect/ui/Feature";
import { PluginName } from "@usepico/kernel-api";
import type { Daemon } from "./daemon.ts";
import { bind, type Handler, type Hook, type Spec } from "./hook.ts";
import type { Layout } from "./layout.ts";
import type { Loaded } from "./loaded.ts";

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

// What Feature.render adds to a component's requirements: the Feature's Self, whose key names it.
interface Rendered {
  readonly key: `feature/${string}`;
}

type FeatureIds<A extends Api> = A["features"][number] extends infer F
  ? F extends Context.Key<infer I, infer _>
    ? I
    : never
  : never;

type FeaturesOf<A extends Api> = [FeatureIds<A>] extends [never]
  ? { readonly features?: Layer.Layer<never, never, Services | Rendered> }
  : { readonly features: Layer.Layer<FeatureIds<A>, never, Services | Rendered> };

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
  // Feature.toLayer only captures the context it is built in, and a Feature its component renders
  // comes from the tab's context at render time, so the build needs no provider for one.
  features: (implementation.features ?? Layer.empty) as Layer.Layer<never, never, Services>,
  tabs: implementation.tabs ?? [],
  hooks: implementation.hooks ?? [],
});

export const isDefined = (u: unknown): u is Defined => Predicate.hasProperty(u, TypeId);

const featureKey = "feature/";

// The names of the Features in the context it runs in. Feature.render fails its caller when nothing
// provides the Feature, and a component's subscription runs in the context its Feature.render
// reads, so a component that renders Features no plugin may provide checks there first.
export const provided: Effect.Effect<ReadonlySet<string>> = Effect.map(
  Effect.context<never>(),
  (context) =>
    new Set(
      Array.from(context.mapUnsafe.keys(), (key) =>
        key.startsWith(featureKey) ? key.slice(featureKey.length) : undefined,
      ).filter(Predicate.isNotUndefined),
    ),
);
