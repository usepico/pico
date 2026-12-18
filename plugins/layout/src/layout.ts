import * as Schema from "effect/Schema";
import { getLeaves } from "react-mosaic-component";
import { Call } from "@usepico/ui-api";
import { activeOf, PaneId, paneOf, panesOf, TabId, TreeSchema, updated } from "./tree.ts";

export const SpaceId = Schema.String.pipe(Schema.brand("SpaceId"));
export type SpaceId = typeof SpaceId.Type;

const Tab = Schema.Union([
  Schema.TaggedStruct("Launcher", {}),
  Schema.TaggedStruct("View", { call: Call }),
]);
export type Tab = typeof Tab.Type;

const Space = Schema.Struct({
  id: SpaceId,
  root: Schema.NullOr(TreeSchema),
  tabs: Schema.Record(Schema.String, Tab),
  recent: Schema.Array(TabId),
});
export type Space = typeof Space.Type;

const LayoutSchema = Schema.Struct({
  version: Schema.Literal(1),
  spaces: Schema.NonEmptyArray(Space),
  current: SpaceId,
  known: Schema.Record(
    Schema.String,
    Schema.Struct({ title: Schema.String, tool: Schema.optionalKey(Schema.Literal(true)) }),
  ),
});
export type Layout = typeof LayoutSchema.Type;

const canonical = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

export const keyOf = (call: Call) => JSON.stringify([call.action, canonical(call.input)]);

export const launcher: Tab = { _tag: "Launcher" };

export const currentOf = (layout: Layout): Space =>
  layout.spaces.find((space) => space.id === layout.current) ?? layout.spaces[0];

export const focusedOf = (space: Space): TabId | undefined => space.recent[0];

const settle = (space: Space): Space => {
  if (space.root === null) return space;
  const updates = panesOf(space.root).map(({ path, pane }) => {
    const shown = space.recent.find((tab) => pane.tabs.includes(tab)) ?? activeOf(pane);
    return { path, spec: { activeTabIndex: { $set: pane.tabs.indexOf(shown) } } };
  });
  return { ...space, root: updated(space.root, updates) };
};

type Spaces = Layout["spaces"];

const mapSpaces = (spaces: Spaces, f: (space: Space) => Space): Spaces => {
  const [first, ...rest] = spaces;
  return [f(first), ...rest.map(f)];
};

export const withSpace = (layout: Layout, next: Space): Layout => ({
  ...layout,
  spaces: mapSpaces(layout.spaces, (space) => (space.id === next.id ? settle(next) : space)),
});

export const emptySpace = (id: SpaceId, pane: PaneId, tab: TabId): Space => ({
  id,
  root: paneOf(pane, tab),
  tabs: { [tab]: launcher },
  recent: [tab],
});

export const fresh = (): Layout => ({
  version: 1,
  spaces: [emptySpace(SpaceId.make("s1"), PaneId.make("p1"), TabId.make("t1"))],
  current: SpaceId.make("s1"),
  known: {},
});

export const paneIdsOf = (space: Space) => panesOf(space.root).map(({ pane }) => pane.id);

const consistent = (layout: Layout) => {
  const spaceIds = layout.spaces.map((space) => space.id);
  const tabIds = layout.spaces.flatMap((space) => getLeaves<TabId>(space.root));
  const paneIds = layout.spaces.flatMap(paneIdsOf);
  const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
    a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
  return (
    new Set(spaceIds).size === spaceIds.length &&
    spaceIds.includes(layout.current) &&
    new Set(tabIds).size === tabIds.length &&
    new Set(paneIds).size === paneIds.length &&
    layout.spaces.every((space) => {
      const leaves = getLeaves<TabId>(space.root);
      return same(leaves, Object.keys(space.tabs)) && same(leaves, space.recent);
    })
  );
};

const decodeLayout = Schema.decodeUnknownOption(LayoutSchema);

export const restore = (saved: Schema.Json | undefined): Layout => {
  const decoded = decodeLayout(saved);
  if (decoded._tag === "None" || !consistent(decoded.value)) return fresh();
  const layout = decoded.value;
  return { ...layout, spaces: mapSpaces(layout.spaces, settle) };
};

export const encode = (layout: Layout): Schema.Json => Schema.encodeSync(LayoutSchema)(layout);

export const pruned = (layout: Layout): Layout => {
  const open = new Set(
    layout.spaces.flatMap((space) =>
      Object.values(space.tabs).flatMap((tab) => (tab._tag === "View" ? [keyOf(tab.call)] : [])),
    ),
  );
  const kept = Object.entries(layout.known).filter(([key]) => open.has(key));
  return kept.length === Object.keys(layout.known).length
    ? layout
    : { ...layout, known: Object.fromEntries(kept) };
};
