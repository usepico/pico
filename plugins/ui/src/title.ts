import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import type { Services } from "./ui-plugin.ts";

type Titles = Stream.Stream<string, unknown, Services | Query.Cache>;

export interface Title<Key extends string = string> {
  readonly key: Key;
  // Given the props of a tab, encoded.
  readonly of: string | ((props: unknown) => Titles);
}

// What a tab that shows the Feature is called: one string for all of them, which also names the Feature in
// the menus, or the newest item of a stream made from the tab's props, which runs while the tab is there.
export const title = <Self, Props, Events, const Key extends `feature/${string}`>(
  feature: Feature.Service<Self, Props, Events> & { readonly key: Key },
  of: string | ((props: Props) => Titles),
): Title<Key> => ({
  key: feature.key,
  of:
    typeof of === "string"
      ? of
      : (props) => Stream.unwrap(Effect.map(Schema.decodeUnknownEffect(feature.props)(props), of)),
});
