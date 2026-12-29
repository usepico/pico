import type { Binding } from "./api.ts";
import { type Chord, chordOf, pressedOf, shown, type System, takenInField } from "./keys.ts";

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

const offered = ({ bindings, labels }: Known, system: System) =>
  bindings.flatMap((binding) => {
    const chord = chordOf(binding.key, system);
    return chord !== undefined && labels.has(binding.command) ? [{ binding, chord }] : [];
  });

const follows = (a: Chord, b: Chord) =>
  /^[0-9]$/u.test(a.key) &&
  a.ctrl === b.ctrl &&
  a.meta === b.meta &&
  a.alt === b.alt &&
  a.shift === b.shift &&
  Number(b.key) === Number(a.key) + 1;

// Adjacent bindings of one label whose keys differ in consecutive digits are one row, such as ⌘1…9.
const rowsOf = (
  bound: ReadonlyArray<{ readonly label: string; readonly chord: Chord }>,
  system: System,
): ReadonlyArray<Row> => {
  const runs: Array<{ label: string; first: Chord; last: Chord }> = [];
  for (const { label, chord } of bound) {
    const run = runs.at(-1);
    if (run?.label === label && follows(run.last, chord)) run.last = chord;
    else runs.push({ label, first: chord, last: chord });
  }
  return runs.map(({ label, first, last }) => ({
    label,
    key: first === last ? shown(first, system) : `${shown(first, system)}…${last.key}`,
  }));
};

export const groupsOf = (known: Known, system: System): ReadonlyArray<Group> => {
  const bound = offered(known, system);
  const rowsIn = (sidebar: string | undefined) =>
    rowsOf(
      bound
        .filter((each) => each.binding.sidebar === sidebar)
        .map(({ binding, chord }) => ({
          label: known.labels.get(binding.command) ?? binding.command,
          chord,
        })),
      system,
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

// The key that runs a command now: the first binding of it that holds for the chosen sidebar.
const keyOf = (known: Known, chosen: string | null, command: string, system: System) => {
  const bound = offered(known, system).find(
    ({ binding }) =>
      binding.command === command && (binding.sidebar === undefined || binding.sidebar === chosen),
  );
  return bound === undefined ? undefined : shown(bound.chord, system);
};

// The key of each command that has one now.
export const keysOf = (known: Known, chosen: string | null, system: System) =>
  [...new Set(offered(known, system).map(({ binding }) => binding.command))].flatMap((command) => {
    const key = keyOf(known, chosen, command, system);
    return key === undefined ? [] : [{ command, key }];
  });

// What a button that stands for a command is titled: its label and the key that runs it now.
export const hintOf = (
  known: Known,
  chosen: string | null,
  command: string,
  system: System,
): string | undefined => {
  const label = known.labels.get(command);
  const key = keyOf(known, chosen, command, system);
  return label === undefined || key === undefined ? undefined : `${label} (${key})`;
};

const inField = (target: EventTarget | null) =>
  target instanceof Element &&
  (target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])") !==
    null ||
    (target instanceof HTMLElement && target.isContentEditable));

const modalOpen = () => document.querySelector('dialog[open], [aria-modal="true"]');

export const commandOf = (
  known: Known,
  chosen: string | null,
  event: KeyboardEvent,
  system: System,
): string | undefined => {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState("AltGraph"))
    return undefined;
  const modal = modalOpen();
  const typing = inField(event.target);
  const command = pressedOf(
    offered(known, system).filter(
      ({ binding, chord }) =>
        (binding.sidebar === undefined || binding.sidebar === chosen) &&
        (!typing || takenInField(chord)),
    ),
    event,
  )?.binding.command;
  return modal === null || modal.getAttribute("data-command") === command ? command : undefined;
};
