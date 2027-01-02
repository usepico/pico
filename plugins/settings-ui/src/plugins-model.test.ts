import { expect, it } from "@effect/vitest";
import { matches } from "@usepico/settings-ui/model";
import {
  alsoTurned,
  neededPackages,
  offBelow,
  runningOf,
  stopsWith,
  type Switch,
  waitingForRestart,
} from "@usepico/settings-ui/model";

const one = (
  name: string,
  requires: ReadonlyArray<string> = [],
  rest: Partial<Switch> = {},
): Switch => ({
  package: `@usepico/${name}`,
  name: `pico/${name}`,
  requires,
  enabled: true,
  enabledAtStart: true,
  own: true,
  description: null,
  ...rest,
});

// loop needs transcript and models, aside needs loop, models-ui needs models and loop, titles needs transcript.
const all = [
  one("transcript"),
  one("models"),
  one("loop", ["pico/transcript", "pico/models", "pico/kernel"]),
  one("aside", ["pico/loop"]),
  one("models-ui", ["pico/models", "pico/loop", "pico/ui"]),
  one("titles", ["pico/transcript"]),
  one("ui"),
  one("settings-ui", ["pico/ui", "pico/settings"]),
  one("settings"),
  one("server"),
];
const names = (rows: ReadonlyArray<Switch>) =>
  rows.map((row) => row.name).toSorted((a, b) => String(a).localeCompare(String(b)));
const off = (name: string) => ({ [`@usepico/${name}`]: false });

it("stops a plugin with each plugin it requires, directly or through another, by name", () => {
  const running = runningOf(all, off("models"));
  expect(names(all.filter((row) => !running.has(row.package)))).toStrictEqual([
    "pico/aside",
    "pico/loop",
    "pico/models",
    "pico/models-ui",
  ]);
  expect(runningOf(all, {}).size).toBe(all.length);
});

it("counts a plugin that requires a name with no row, such as pico/kernel, as running", () => {
  expect(runningOf(all, {}).has("@usepico/loop")).toBe(true);
});

it("names the plugins that stop with one, the ones that would stop with it that are still chosen on, and the plugins it is off for", () => {
  const chosen = off("models");
  const running = runningOf(all, chosen);
  const models = all[1] as Switch;
  expect(names(stopsWith(all, chosen, running, models))).toStrictEqual([
    "pico/aside",
    "pico/loop",
    "pico/models-ui",
  ]);
  const bothOff = { ...chosen, ...off("aside") };
  expect(names(stopsWith(all, bothOff, runningOf(all, bothOff), models))).toStrictEqual([
    "pico/loop",
    "pico/models-ui",
  ]);
  const aside = all[3] as Switch;
  expect(names(offBelow(all, chosen, aside))).toStrictEqual(["pico/models"]);
  expect(names(offBelow(all, { ...off("models"), ...off("transcript") }, aside))).toStrictEqual([
    "pico/models",
    "pico/transcript",
  ]);
});

it("counts what also turns off and on beyond the plugins the user flipped", () => {
  expect(names(alsoTurned(all, off("models")).off)).toStrictEqual([
    "pico/aside",
    "pico/loop",
    "pico/models-ui",
  ]);
  expect(alsoTurned(all, off("models")).on).toStrictEqual([]);
  const sleeping = all.map((row) =>
    row.name === "pico/models" ? { ...row, enabled: false } : row,
  );
  const back = alsoTurned(sleeping, { "@usepico/models": true });
  expect(names(back.on)).toStrictEqual(["pico/aside", "pico/loop", "pico/models-ui"]);
  expect(back.off).toStrictEqual([]);
  expect(
    alsoTurned(all, { ...off("models"), ...off("loop") }).off.map((row) => row.name),
  ).not.toContain("pico/loop");
});

it("leaves a cycle of requires off rather than looping", () => {
  const cycle = [one("a", ["pico/b"]), one("b", ["pico/a"])];
  expect(runningOf(cycle, {}).size).toBe(0);
});

it("needs the plugins the page requires and the connection, and no others", () => {
  expect(
    names(all.filter((row) => neededPackages(all, "pico/settings-ui").has(row.package))),
  ).toStrictEqual(["pico/server", "pico/settings", "pico/settings-ui", "pico/ui"]);
});

it("lists what waits for a restart by the plugins whose choice differs from the start", () => {
  const rows = [
    one("a", [], { enabled: false }),
    one("b"),
    one("c", [], { enabledAtStart: false }),
  ];
  expect(names(waitingForRestart(rows))).toStrictEqual(["pico/a", "pico/c"]);
});

it("matches only a text that holds every word of the query, in any case", () => {
  expect(matches("relay addr", "pico/relay Address The relay your phone connects through")).toBe(
    true,
  );
  expect(matches("RELAY phone", "pico/relay address")).toBe(false);
  expect(matches("  ", "anything")).toBe(true);
});
