import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import type { Services } from "../ui-plugin.ts";

type Titles = Stream.Stream<string, unknown, Services | Query.Cache>;

export interface Title<Key extends string = string> {
  readonly key: Key;
  // Given the props of a tab, encoded.
  readonly of: string | ((props: unknown) => Titles);
}

type Named<Props> = string | ((props: Props) => Titles);

// What a tab that shows the Feature is called: one string for all of them, which also names the Feature in
// the menus, or the newest item of a stream made from the tab's props, which runs while the tab is there,
// with the Feature's name in the menus.
export const title = <Self, Props, Events, const Key extends `feature/${string}`>(
  feature: Feature.Service<Self, Props, Events> & { readonly key: Key },
  of: Named<Props>,
): Title<Key> => ({
  key: feature.key,
  of:
    typeof of === "string"
      ? of
      : (props) => Stream.unwrap(Effect.map(Schema.decodeUnknownEffect(feature.props)(props), of)),
});

export type Unsaved = "unsaved";

type Marks = Stream.Stream<Unsaved | null, unknown, Services | Query.Cache>;

export interface Mark<Key extends string = string> {
  readonly key: Key;
  // Given the props of a tab, encoded.
  readonly of: (props: unknown) => Marks;
}

// The mark of a tab that shows the Feature: the newest item of a stream made from the tab's props, which
// runs while the tab is there. "unsaved" shows a dot in the place of the tab's close button, and null none.
export const mark = <Self, Props, Events, const Key extends `feature/${string}`>(
  feature: Feature.Service<Self, Props, Events> & { readonly key: Key },
  of: (props: Props) => Marks,
): Mark<Key> => ({
  key: feature.key,
  of: (props) => Stream.unwrap(Effect.map(Schema.decodeUnknownEffect(feature.props)(props), of)),
});
