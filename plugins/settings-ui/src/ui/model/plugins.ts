import * as Schema from "effect/Schema";

// The plugins the Plugins page lists, the order they stop in and what each row says about itself.
export const Switch = Schema.Struct({
  package: Schema.String,
  name: Schema.NullOr(Schema.String),
  requires: Schema.NullOr(Schema.Array(Schema.String)),
  enabled: Schema.Boolean,
  enabledAtStart: Schema.Boolean,
  own: Schema.Boolean,
  description: Schema.NullOr(Schema.String),
});
export type Switch = typeof Switch.Type;

// Whether each package is on or off in the changes the user has not saved yet, by package. A package
// with no entry keeps what pico.toml chooses now.
export type Chosen = Readonly<Record<string, boolean>>;

export const titleOf = (one: Switch) => one.name ?? one.package;

// The page needs these plugins and the ones they require. pico/server is the window's connection, which
// no plugin requires.
const connection = "pico/server";

// The plugins the page needs, by package: itself, what it requires and, again, what those require.
export const neededPackages = (all: ReadonlyArray<Switch>, self: string): ReadonlySet<string> => {
  const byName = new Map(
    all.flatMap((one) => (one.name === null ? [] : [[one.name, one] as const])),
  );
  const found = new Set<string>();
  const visit = (name: string) => {
    const one = byName.get(name);
    if (one === undefined || found.has(one.package)) return;
    found.add(one.package);
    for (const required of one.requires ?? []) visit(required);
  };
  visit(self);
  visit(connection);
  return found;
};

export const isChosenOn = (one: Switch, chosen: Chosen) => chosen[one.package] ?? one.enabled;

// The packages that run when each plugin in `chosen` is as chosen: on, and every plugin it requires runs. A
// required name with no row, such as pico/kernel, is always there.
export const runningOf = (all: ReadonlyArray<Switch>, chosen: Chosen): ReadonlySet<string> => {
  const byName = new Map(
    all.flatMap((one) => (one.name === null ? [] : [[one.name, one] as const])),
  );
  const known = new Map<string, boolean>();
  const runs = (one: Switch, path: ReadonlySet<string>): boolean => {
    const earlier = known.get(one.package);
    if (earlier !== undefined) return earlier;
    if (path.has(one.package)) return false;
    const next = new Set(path).add(one.package);
    const answer =
      isChosenOn(one, chosen) &&
      (one.requires ?? []).every((name) => {
        const required = byName.get(name);
        return required === undefined || runs(required, next);
      });
    known.set(one.package, answer);
    return answer;
  };
  return new Set(all.filter((one) => runs(one, new Set())).map((one) => one.package));
};

// The plugins that need this one, directly or not, which `running` leaves out although they are chosen on.
export const stopsWith = (
  all: ReadonlyArray<Switch>,
  chosen: Chosen,
  running: ReadonlySet<string>,
  one: Switch,
): ReadonlyArray<Switch> => {
  if (one.name === null) return [];
  const needs = (other: Switch, seen: ReadonlySet<string>): boolean =>
    other.requires !== null &&
    other.requires.some((name) => {
      if (name === one.name) return true;
      const next = all.find((each) => each.name === name);
      return (
        next !== undefined &&
        !seen.has(next.package) &&
        needs(next, new Set(seen).add(next.package))
      );
    });
  return all.filter(
    (other) =>
      other.package !== one.package &&
      isChosenOn(other, chosen) &&
      !running.has(other.package) &&
      needs(other, new Set([other.package])),
  );
};

// The plugins this one needs, directly or not, which have a row.
const requiredBy = (all: ReadonlyArray<Switch>, one: Switch): ReadonlyArray<Switch> => {
  const seen = new Set<string>();
  const out: Array<Switch> = [];
  const visit = (current: Switch) => {
    for (const name of current.requires ?? []) {
      const required = all.find((each) => each.name === name);
      if (required === undefined || seen.has(required.package)) continue;
      seen.add(required.package);
      out.push(required);
      visit(required);
    }
  };
  visit(one);
  return out;
};

// The plugins that are off, among those this one needs, with the root causes only: the ones chosen off.
export const offBelow = (
  all: ReadonlyArray<Switch>,
  chosen: Chosen,
  one: Switch,
): ReadonlyArray<Switch> =>
  requiredBy(all, one).filter((required) => !isChosenOn(required, chosen));

// The plugins this one needs that were off when this start read pico.toml, which is why it did not start.
export const offAtStartBelow = (all: ReadonlyArray<Switch>, one: Switch): ReadonlyArray<Switch> =>
  requiredBy(all, one).filter((required) => !required.enabledAtStart);

// The packages whose choice differs from pico.toml now.
export const changedPackages = (
  all: ReadonlyArray<Switch>,
  chosen: Chosen,
): ReadonlyArray<string> =>
  all
    .filter((one) => chosen[one.package] !== undefined && chosen[one.package] !== one.enabled)
    .map((one) => one.package);

// What saving would also turn off or on, beyond the plugins the user flipped: plugins that run now and
// would not, or the other way round, with the choice of their own unchanged.
export const alsoTurned = (all: ReadonlyArray<Switch>, chosen: Chosen) => {
  const before = runningOf(all, {});
  const after = runningOf(all, chosen);
  const flipped = new Set(changedPackages(all, chosen));
  const turned = all.filter(
    (one) => !flipped.has(one.package) && before.has(one.package) !== after.has(one.package),
  );
  return {
    off: turned.filter((one) => !after.has(one.package)),
    on: turned.filter((one) => after.has(one.package)),
  };
};

// Plugins whose choice in pico.toml is not the one this start read, which a restart applies.
export const waitingForRestart = (all: ReadonlyArray<Switch>): ReadonlyArray<Switch> =>
  all.filter((one) => one.enabled !== one.enabledAtStart);
