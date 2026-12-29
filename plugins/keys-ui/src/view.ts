import type { Binding } from "./api.ts";
import { type Chord, parseKey, pressedOf, shown } from "./keys.ts";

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

const follows = (a: Chord, b: Chord) =>
  /^[0-9]$/u.test(a.char) &&
  a.mod === b.mod &&
  a.alt === b.alt &&
  a.shift === b.shift &&
  Number(b.char) === Number(a.char) + 1;

// Adjacent bindings of one label whose keys differ in consecutive digits are one row, such as ⌘1…9.
const rowsOf = (
  bound: ReadonlyArray<{ readonly label: string; readonly chord: Chord }>,
  mac: boolean,
): ReadonlyArray<Row> => {
  const runs: Array<{ label: string; first: Chord; last: Chord }> = [];
  for (const { label, chord } of bound) {
    const run = runs.at(-1);
    if (run?.label === label && follows(run.last, chord)) run.last = chord;
    else runs.push({ label, first: chord, last: chord });
  }
  return runs.map(({ label, first, last }) => ({
    label,
    key: first === last ? shown(first, mac) : `${shown(first, mac)}…${last.char}`,
  }));
};

export const groupsOf = (known: Known, mac: boolean): ReadonlyArray<Group> => {
  const bound = offered(known);
  const rowsIn = (sidebar: string | undefined) =>
    rowsOf(
      bound
        .filter((each) => each.binding.sidebar === sidebar)
        .map(({ binding, chord }) => ({
          label: known.labels.get(binding.command) ?? binding.command,
          chord,
        })),
      mac,
    );
  return [
    { sidebar: null, title: "Everywhere", rows: rowsIn(undefined) },
    ...known.sidebars.map(({ feature, title }) => ({
      sidebar: feature,
      title: `${title} sidebar`,
      rows: rowsIn(feature),
    })),
  ].filter((group) => group.rows.length > 0);
};

// What a button that stands for a command is titled: its label and the key that runs it now.
export const hintOf = (
  known: Known,
  chosen: string | null,
  command: string,
  mac: boolean,
): string | undefined => {
  const label = known.labels.get(command);
  const key = offered(known).find(
    ({ binding }) =>
      binding.command === command && (binding.sidebar === undefined || binding.sidebar === chosen),
  );
  return label === undefined || key === undefined
    ? undefined
    : `${label} (${shown(key.chord, mac)})`;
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
  return pressedOf(
    offered(known).filter(
      ({ binding, chord }) =>
        (binding.sidebar === undefined || binding.sidebar === chosen) && (!typing || chord.mod),
    ),
    event,
  )?.binding.command;
};
