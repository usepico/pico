import type * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import { PluginName } from "@usepico/kernel-api";
import type { Command } from "./command/command.ts";
import type { Copies } from "./copies.ts";
import type { Daemon } from "./daemon.ts";
import type { Drafts } from "./drafts.ts";
import type { Entries } from "./entries.ts";
import type { Lines } from "./lines.ts";
import { bind, type Handler, type Hook, type Spec } from "./hook.ts";
import type { Preset } from "./presets/preset.ts";
import type { Layout } from "./tabs/layout.ts";
import type { Loaded } from "./loaded.ts";
import type { ShownTab, Tabs } from "./tabs/tabs.ts";
import type { Mark, Title } from "./tabs/tab-labels.ts";

export { type Mark, mark, type Title, title, type Unsaved } from "./tabs/tab-labels.ts";
export { type Command, CommandFailed, type Opened, type Ready } from "./command/command.ts";
export {
  type Contributions,
  type LoadFailure,
  LoadFailures,
  Loaded,
  type ReadyOpener,
} from "./loaded.ts";
export { type PanelTree, type Preset, preset, type Size } from "./presets/preset.ts";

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

export type Services = Copies | Daemon | Drafts | Entries | Layout | Lines | Loaded | Tabs;

// What Feature.render adds to a component's requirements: the Feature's Self, whose key names it.
interface Rendered {
  readonly key: `feature/${string}`;
}

type FeatureIds<A extends Api> = A["features"][number] extends infer F
  ? F extends Context.Key<infer I, infer _>
    ? I
    : never
  : never;

type FeatureKeys<A extends Api> = A["features"][number] extends infer F
  ? F extends { readonly key: infer Key extends string }
    ? Key
    : never
  : never;

type FeaturesOf<A extends Api> = [FeatureIds<A>] extends [never]
  ? { readonly features?: Layer.Layer<never, never, Services | Rendered | Query.Cache> }
  : { readonly features: Layer.Layer<FeatureIds<A>, never, Services | Rendered | Query.Cache> };

// Hook handlers, or a stream of whole lists of them, each taking the place of the one before.
export type Handlers<R = never> =
  | ReadonlyArray<Handler>
  | Stream.Stream<ReadonlyArray<Handler>, never, R>;

type WindowHandlers = Handlers<Services | Query.Cache>;

// An entry of a + menu that makes what it opens. open gets the tabs of the Panel whose + it is, the active
// one first, and answers the tab to open there. The plugin's layer stays open, and a new version of it
// waits, until it has.
export interface Opener {
  readonly label: string;
  readonly open: (panel: ReadonlyArray<ShownTab>) => Effect.Effect<ShownTab>;
}

// tabs are the Features the + menu offers and sidebars those a Space's sidebar can show, so each must
// open with no props; other Features open only through Layout.open or an opener. openers are the + menu's
// entries above those of tabs, now and after each change. titles name the plugin's own Features; one
// without a title goes by its name. marks tell of the plugin's own Features whether a tab shows a dot.
// commands are what the plugin offers to run from anywhere in the window, each named under the plugin's
// name. presets are layouts a Space can start from, each named under the plugin's name. bar are Features,
// with no props, that the desktop window shows at the end of its top bar.
export type Implementation<
  A extends Api,
  H extends WindowHandlers = ReadonlyArray<Handler>,
> = FeaturesOf<A> & {
  readonly replaces?: Layer.Layer<never, never, Services | Rendered>;
  readonly tabs?: ReadonlyArray<Feature.Any>;
  readonly openers?: Stream.Stream<ReadonlyArray<Opener>, never, Services | Query.Cache>;
  readonly sidebars?: ReadonlyArray<Feature.Any>;
  readonly titles?: ReadonlyArray<Title<FeatureKeys<A>>>;
  readonly marks?: ReadonlyArray<Mark<FeatureKeys<A>>>;
  readonly hooks?: H;
  readonly commands?: ReadonlyArray<Command<`${A["name"]}/${string}`>>;
  readonly presets?: ReadonlyArray<Preset & { readonly id: `${A["name"]}/${string}` }>;
  readonly bar?: ReadonlyArray<Feature.Any>;
};

export interface Defined<A extends Api = Api, H = ReadonlyArray<Handler>> {
  readonly [TypeId]: typeof TypeId;
  readonly api: A;
  readonly features: Layer.Layer<never, never, Services>;
  readonly replaces: Layer.Layer<never, never, Services>;
  readonly tabs: ReadonlyArray<Feature.Any>;
  readonly openers: Stream.Stream<ReadonlyArray<Opener>, never, Services | Query.Cache>;
  readonly sidebars: ReadonlyArray<Feature.Any>;
  readonly titles: ReadonlyArray<Title>;
  readonly marks: ReadonlyArray<Mark>;
  readonly hooks: H;
  readonly commands: ReadonlyArray<Command>;
  readonly presets: ReadonlyArray<Preset>;
  readonly bar: ReadonlyArray<Feature.Any>;
}

// A plugin as the window loads it, whichever way it gives its handlers.
export type AnyDefined = Defined<Api, WindowHandlers>;

// A plugin provides only Features named under its own name; it changes another plugin's with replaces.
type Own<Name extends string> = Contract & { readonly key: `feature/${Name}/${string}` };

export const api = <
  const Name extends string,
  const Features extends ReadonlyArray<Own<Name>> = readonly [],
  const Hooks extends Readonly<Record<string, Pick<Spec<never>, "description" | "onFailure">>> = {},
>(
  name: Name,
  spec: {
    // The window gives <name>/original the implementation of <name>'s owner.
    readonly features?: Extract<Features[number]["key"], `${string}/original`> extends never
      ? Features
      : never;
    readonly hooks?: Hooks;
  },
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

export const define = <A extends Api, const H extends WindowHandlers = ReadonlyArray<Handler>>(
  api: A,
  implementation: Implementation<A, H>,
): Defined<A, H> => ({
  [TypeId]: TypeId,
  api,
  // Feature.toLayer only captures the context it is built in, and a Feature its component renders
  // comes from the tab's context at render time, so the build needs no provider for one.
  features: (implementation.features ?? Layer.empty) as Layer.Layer<never, never, Services>,
  replaces: (implementation.replaces ?? Layer.empty) as Layer.Layer<never, never, Services>,
  tabs: implementation.tabs ?? [],
  openers: implementation.openers ?? Stream.succeed([]),
  sidebars: implementation.sidebars ?? [],
  titles: implementation.titles ?? [],
  marks: implementation.marks ?? [],
  hooks: implementation.hooks ?? ([] as ReadonlyArray<Handler> as H),
  commands: implementation.commands ?? [],
  presets: implementation.presets ?? [],
  bar: implementation.bar ?? [],
});

export interface Original<Key extends string> {
  readonly key: `${Key}/original`;
}

// The Feature under which the window gives a replacer the implementation of the plugin that owns
// feature, so the replacer's component can show it inside its own.
export const original = <Self, Props, Events, const Key extends `feature/${string}`>(
  feature: Feature.Service<Self, Props, Events> & { readonly key: Key },
) =>
  Feature.Service<Original<Key>>()(`${feature[Feature.TypeId].name}/original`, {
    props: feature.props,
    events: feature.events,
  });

export const isDefined = (u: unknown): u is AnyDefined => Predicate.hasProperty(u, TypeId);
