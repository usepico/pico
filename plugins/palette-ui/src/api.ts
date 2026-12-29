import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import type { Mark } from "./match.ts";

export { type Mark, matchItems } from "./match.ts";

export const PaletteUiApi = Plugin.api("pico/palette-ui", {});

// A source's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Source = Schema.Struct({ type: ActionName, title: Schema.String });
export type Source = typeof Source.Type;

export interface Item<R = never> {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly marks?: ReadonlyArray<Mark>;
  readonly run: Effect.Effect<UiPlugin.Opened | null, UiPlugin.CommandFailed, R>;
}

export interface SourceImpl<R> {
  readonly search: (
    query: string,
  ) => Stream.Stream<ReadonlyArray<Item<R>>, UiPlugin.CommandFailed, R>;
}

export interface SourceService {
  readonly search: (query: string) => Stream.Stream<ReadonlyArray<Item>, UiPlugin.CommandFailed>;
}

declare const SourceType: unique symbol;
export interface SourceOf<T extends string> {
  readonly [SourceType]: T;
  readonly key: `feature/${T}/source`;
}

export interface PaletteSourceOf<T extends string> extends Context.Key<SourceOf<T>, SourceService> {
  readonly key: `feature/${T}/source`;
  readonly [Feature.TypeId]: { readonly name: `${T}/source` };
  readonly props: Schema.Codec<unknown, unknown>;
  readonly toLayer: <R>(source: SourceImpl<R>) => Layer.Layer<SourceOf<T>, never, R>;
}

const sources = new Map<string, unknown>();

const sourceOf = <const T extends string>(type: T): PaletteSourceOf<T> => {
  const key = Context.Service<SourceOf<T>, SourceService>(`feature/${type}/source`);
  return Object.assign(key, {
    key: `feature/${type}/source` as const,
    [Feature.TypeId]: { name: `${type}/source` } as const,
    props: Schema.Struct({}),
    toLayer: <R>(source: SourceImpl<R>) =>
      Layer.effect(
        key,
        Effect.map(Effect.context<R>(), (context): SourceService => ({
          search: (query) =>
            Stream.suspend(() => source.search(query)).pipe(
              Stream.map((items) =>
                items.map((item) => ({
                  ...item,
                  run: Effect.provideContext(item.run, context),
                })),
              ),
              Stream.provideContext(context),
            ),
        })),
      ),
  });
};

// The service a source provides, found by its type. The plugin that owns the type provides it, in the
// `features` of its UI plugin, and lists the type in `PaletteUi.hooks.sources`.
export const PaletteSource = <const T extends string>(type: T): PaletteSourceOf<T> => {
  const known = sources.get(type);
  if (known !== undefined) return known as PaletteSourceOf<T>;
  const made = sourceOf(type);
  sources.set(type, made);
  return made;
};

const outsideOwnTypes = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Source>>): string | undefined => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added a source of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((s) => s.type === type) !== at);
  return repeated === undefined ? undefined : `lists the source type ${repeated.type} twice`;
};

export const commandsType = "pico/palette-ui/commands";
export const pagesType = "pico/palette-ui/pages";

export const baseSources: ReadonlyArray<Source> = [
  { type: ActionName.make(commandsType), title: "Commands" },
  { type: ActionName.make(pagesType), title: "Pages" },
];

export const Sources = UiHook.define({
  description:
    'The groups of the search box that Mod+K opens in the desktop window, in the order they show, each as { type, title }. The value starts with "Commands", which holds the commands that plugins offer, and "Pages", which holds the Features that plugins list in `tabs`. A group shows only the rows its source answers: the plugin whose name the type starts with provides the source with `PaletteSource(type).toLayer({ search })` in the `features` of its UI plugin. A handler may keep, reorder or drop any group, and adds groups only of types under its own plugin name, such as acme/notes-ui/notes for acme/notes-ui; a handler that adds a group of another plugin\'s type, lists a type twice, throws or returns groups the schema rejects is skipped. A group whose type no plugin provides shows nothing and is reported once as a warning.',
  value: Schema.Array(Source),
  onFailure: "skip",
  check: outsideOwnTypes,
});

export class PaletteBox extends Feature.Service<PaletteBox>()("pico/palette-ui/box", {
  props: Schema.Struct({}),
}) {}

export const PaletteUi = UiPlugin.api("pico/palette-ui", {
  features: [PaletteBox, PaletteSource(commandsType), PaletteSource(pagesType)],
  hooks: { sources: Sources },
});

export const openId = "pico/palette-ui/open";
