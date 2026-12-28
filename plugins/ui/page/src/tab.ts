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

const swapped = (value: unknown, from: string, to: string): unknown =>
  value === from
    ? to
    : Array.isArray(value)
      ? value.map((item) => swapped(item, from, to))
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, swapped(item, from, to)]),
          )
        : value;

// The tab with each prop that is the id from now the id to, as a tab follows a draft that moved to
// another id; undefined for a tab that holds no from.
export const followed = (tab: Tab, from: string, to: string): Tab | undefined =>
  JSON.stringify(tab.props).includes(`"${from}"`)
    ? { feature: tab.feature, props: swapped(tab.props, from, to) }
    : undefined;
