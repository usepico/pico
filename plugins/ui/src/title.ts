import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import type { Services } from "./ui-plugin.ts";

type Titles = Stream.Stream<string, unknown, Services | Query.Cache>;

export interface Title<Key extends string = string> {
  readonly key: Key;
  // What the menus call the Feature, or null to show the Feature's name.
  readonly menu: string | null;
  // Given the props of a tab, encoded.
  readonly of: string | ((props: unknown) => Titles);
}

type Named<Props> = string | ((props: Props) => Titles);

// What a tab that shows the Feature is called: one string for all of them, which also names the Feature in
// the menus; the newest item of a stream made from the tab's props, which runs while the tab is there, with
// the Feature's name in the menus; or both, a fixed `menu` name and a `tab` stream.
export const title = <Self, Props, Events, const Key extends `feature/${string}`>(
  feature: Feature.Service<Self, Props, Events> & { readonly key: Key },
  of: Named<Props> | { readonly menu: string; readonly tab: (props: Props) => Titles },
): Title<Key> => {
  const { menu, tab } =
    typeof of === "object" ? of : { menu: typeof of === "string" ? of : null, tab: of };
  return {
    key: feature.key,
    menu,
    of:
      typeof tab === "string"
        ? tab
        : (props) =>
            Stream.unwrap(Effect.map(Schema.decodeUnknownEffect(feature.props)(props), tab)),
  };
};
