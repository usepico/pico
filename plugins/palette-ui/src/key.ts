import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type { PanelId, ShownTab, UiPlugin } from "@usepico/ui/client";
import type { Mark } from "./match.ts";

export interface Asker {
  readonly panel: PanelId;
  readonly tabs: ReadonlyArray<ShownTab>;
}

export interface Item<R = never> {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tab?: ShownTab;
  readonly marks?: ReadonlyArray<Mark>;
  readonly run: Effect.Effect<UiPlugin.Opened | null, UiPlugin.CommandFailed, R>;
}

export interface SourceImpl<R> {
  readonly search: (
    query: string,
    asker?: Asker,
  ) => Stream.Stream<ReadonlyArray<Item<R>>, UiPlugin.CommandFailed, R>;
}

export interface SourceService {
  readonly search: (
    query: string,
    asker?: Asker,
  ) => Stream.Stream<ReadonlyArray<Item>, UiPlugin.CommandFailed>;
}

declare const SourceType: unique symbol;
interface SourceOf<T extends string> {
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
          search: (query, asker) =>
            Stream.suspend(() => source.search(query, asker)).pipe(
              Stream.map((items) =>
                items.map((item): Item =>
                  // An item whose run is no Effect goes on as sent, for the box to refuse by what the plugin sent.
                  Effect.isEffect(item?.run)
                    ? { ...item, run: Effect.provideContext(item.run, context) }
                    : (item as unknown as Item),
                ),
              ),
              Stream.provideContext(context),
            ),
        })),
      ),
  });
};

export const PaletteSource = <const T extends string>(type: T): PaletteSourceOf<T> => {
  const known = sources.get(type);
  if (known !== undefined) return known as PaletteSourceOf<T>;
  const made = sourceOf(type);
  sources.set(type, made);
  return made;
};
