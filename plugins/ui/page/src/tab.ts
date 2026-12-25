import * as Schema from "effect/Schema";

// What a tab shows: a Feature by name, with props its implementation's schema decodes.
export const Tab = Schema.Struct({ feature: Schema.String, props: Schema.Unknown });
export type Tab = typeof Tab.Type;

export const decodeTab = Schema.decodeUnknownOption(Tab);

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

// Two tabs are the same tab when they show the same Feature with the same props.
export const identityOf = (tab: Tab) => JSON.stringify([tab.feature, canonical(tab.props)]);
