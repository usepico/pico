import type { Binding } from "./api.ts";
import { type Chord, matches, parseKey, shown } from "./keys.ts";

export interface Row {
  readonly label: string;
  readonly key: string;
}

export interface Group {
  readonly sidebar: string | null;
  readonly title: string;
  readonly rows: ReadonlyArray<Row>;
}

export interface Known {
  readonly bindings: ReadonlyArray<Binding>;
  readonly labels: ReadonlyMap<string, string>;
  readonly sidebars: ReadonlyArray<{ readonly feature: string; readonly title: string }>;
}

const offered = ({ bindings, labels }: Known) =>
  bindings.flatMap((binding) => {
    const chord = parseKey(binding.key);
    return chord !== undefined && labels.has(binding.command) ? [{ binding, chord }] : [];
  });

export const groupsOf = (known: Known, mac: boolean): ReadonlyArray<Group> => {
  const bound = offered(known);
  const rowsOf = (sidebar: string | undefined): ReadonlyArray<Row> =>
    bound
      .filter((each) => each.binding.sidebar === sidebar)
      .map(({ binding, chord }) => ({
        label: known.labels.get(binding.command) ?? binding.command,
        key: shown(chord, mac),
      }));
  return [
    { sidebar: null, title: "Everywhere", rows: rowsOf(undefined) },
    ...known.sidebars.map(({ feature, title }) => ({
      sidebar: feature,
      title: `${title} sidebar`,
      rows: rowsOf(feature),
    })),
  ].filter((group) => group.rows.length > 0);
};

const inField = (target: EventTarget | null) =>
  target instanceof Element &&
  (target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])") !==
    null ||
    (target instanceof HTMLElement && target.isContentEditable));

const modalOpen = () => document.querySelector('dialog[open], [aria-modal="true"]') !== null;

export const commandOf = (
  known: Known,
  chosen: string | null,
  event: KeyboardEvent,
): string | undefined => {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState("AltGraph"))
    return undefined;
  if (modalOpen()) return undefined;
  const typing = inField(event.target);
  return offered(known).find(
    ({ binding, chord }: { readonly binding: Binding; readonly chord: Chord }) =>
      (binding.sidebar === undefined || binding.sidebar === chosen) &&
      (!typing || chord.mod) &&
      matches(chord, event),
  )?.binding.command;
};
