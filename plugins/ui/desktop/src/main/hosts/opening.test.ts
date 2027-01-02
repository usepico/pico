import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { partitionOf } from "@usepico/ui-desktop/socket-rule";
import { type HostList, emptyList, withHome } from "@usepico/ui-desktop/host-list";
import type { Loaded } from "@usepico/ui-desktop/host-store";
import { type OpeningInput, openingOf, picoInstalledIn } from "@usepico/ui-desktop/opening";

const key = (home: string) =>
  partitionOf({ _tag: "Home", serverDir: `${home}/data/@usepico/server` });

const opened = (input: Partial<OpeningInput> & { readonly installed?: ReadonlyArray<string> }) =>
  openingOf({
    argv: [],
    env: { HOME: "/Users/ada" },
    platform: "darwin",
    relaunched: false,
    file: { _tag: "Missing" },
    picoInstalled: async (home) => input.installed?.includes(home) ?? false,
    nameOf: async (home) =>
      home.endsWith(".pico-next") ? "Harbor" : `Harbor/${home.split("/").pop()}`,
    ...input,
  });

const next = "/Users/ada/.pico-next";
const dev = "/Users/ada/.pico-dev";
const test = "/Users/ada/.pico-test";

const listOf = (...homes: ReadonlyArray<string>): HostList =>
  homes.reduce(
    (list, home) => withHome(list, { key: key(home), home, name: `Harbor ${home}` }),
    emptyList,
  );
const read = (list: HostList): Loaded => ({ _tag: "Read", list });

describe("what the window opens on", () => {
  it("is the app's home, added by itself, at the first start when a pico is installed in it", async () => {
    const opening = await opened({ installed: [next] });
    expect(opening).toMatchObject({ _tag: "Listed", changed: true });
    if (opening._tag !== "Listed") return;
    expect(opening.list.hosts).toStrictEqual([
      { key: key(next), hostId: null, name: "Harbor", routes: [{ _tag: "Local", home: next }] },
    ]);
    expect(opening.list.current).toBe(key(next));
    expect(opening.shown).toStrictEqual({
      key: key(next),
      home: { _tag: "Home", dir: next, isDefault: true },
    });
  });

  it("is the app's home with no file written when no pico is installed in it, so that one installed later is still added", async () => {
    const opening = await opened({});
    expect(opening).toMatchObject({ _tag: "Listed", changed: false, list: emptyList });
    expect(opening.shown.home).toStrictEqual({ _tag: "Home", dir: next, isDefault: true });
  });

  it("takes the home of PICO_HOME as the app's home, which is not the default one", async () => {
    const opening = await opened({ env: { HOME: "/Users/ada", PICO_HOME: dev }, installed: [dev] });
    expect(opening.shown.home).toStrictEqual({ _tag: "Home", dir: dev, isDefault: false });
  });

  it("adds both at the first start with --home, the app's home first when it holds a pico, and shows the given one", async () => {
    const opening = await opened({ argv: ["--home", dev], installed: [next] });
    if (opening._tag !== "Listed") throw new Error("damaged");
    expect(opening.list.hosts.map(({ name }) => name)).toStrictEqual([
      "Harbor",
      "Harbor/.pico-dev",
    ]);
    expect(opening.list.current).toBe(key(dev));
  });

  it("adds the home given with --home at the first start even when no pico is installed there", async () => {
    const opening = await opened({ argv: ["--home", dev] });
    if (opening._tag !== "Listed") throw new Error("damaged");
    expect(opening.list.hosts.map(({ routes }) => routes[0]?.home)).toStrictEqual([dev]);
    expect(opening.changed).toBe(true);
  });

  it("opens on the host shown last, and changes nothing, when the file has hosts and no home is given", async () => {
    const list = { ...listOf(next, dev, test), current: key(dev) };
    const opening = await opened({ file: read(list), installed: [next] });
    expect(opening).toMatchObject({ _tag: "Listed", changed: false, list });
    expect(opening.shown.key).toBe(key(dev));
  });

  it("does not add the app's home or PICO_HOME once the file exists, so that a removed host stays away", async () => {
    const list = listOf(dev);
    const opening = await opened({
      env: { HOME: "/Users/ada", PICO_HOME: test },
      file: read(list),
      installed: [next, test],
    });
    expect(opening).toMatchObject({ _tag: "Listed", list: { hosts: list.hosts } });
  });

  it("adds a home given with --home to the end and shows it, and only shows one that is there", async () => {
    const list = listOf(next, dev);
    const added = await opened({ argv: ["--home", test], file: read(list) });
    if (added._tag !== "Listed") throw new Error("damaged");
    expect(added.list.hosts.map(({ routes }) => routes[0]?.home)).toStrictEqual([next, dev, test]);
    expect(added).toMatchObject({ changed: true, list: { current: key(test) } });
    const known = await opened({ argv: ["--home", dev], file: read(list) });
    expect(known).toMatchObject({ changed: true, list: { hosts: list.hosts, current: key(dev) } });
    expect(known.shown.key).toBe(key(dev));
  });

  it("shows the host that was shown, and adds nothing, when the app started again for new window code", async () => {
    const list = { ...listOf(next, dev), current: key(next) };
    const opening = await opened({ argv: ["--home", dev], relaunched: true, file: read(list) });
    expect(opening).toMatchObject({ changed: false, list });
    expect(opening.shown.key).toBe(key(next));
    const removed = await opened({ argv: ["--home", test], relaunched: true, file: read(list) });
    if (removed._tag !== "Listed") throw new Error("damaged");
    expect(removed.list.hosts).toHaveLength(2);
  });

  it("shows the first host when the file has hosts and none is current", async () => {
    const list = { ...listOf(next, dev), current: null };
    const opening = await opened({ file: read(list) });
    expect(opening).toMatchObject({ changed: true, list: { current: key(next) } });
  });

  it("shows the home the app was started for when the file has no host", async () => {
    const opening = await opened({ file: read(emptyList), installed: [next] });
    expect(opening).toMatchObject({ _tag: "Listed", changed: false, list: emptyList });
    expect(opening.shown.key).toBe(key(next));
  });

  it("is damaged, and opens the home the app was started for, when the file cannot be read", async () => {
    const opening = await opened({
      argv: ["--home", dev],
      file: { _tag: "Damaged", reason: "the file is damaged" },
      installed: [next],
    });
    expect(opening).toStrictEqual({
      _tag: "Damaged",
      reason: "the file is damaged",
      shown: { key: key(dev), home: { _tag: "Home", dir: dev, isDefault: false } },
    });
  });

  it("shows why there is no home when --home is refused, and leaves the list alone", async () => {
    const list = listOf(next);
    const opening = await opened({ argv: ["--home"], file: read(list) });
    expect(opening).toMatchObject({ _tag: "Listed", changed: false, list });
    expect(opening.shown).toStrictEqual({
      key: "persist:no-home",
      home: { _tag: "NoHome", problem: "option '--home' requires an argument" },
    });
  });
});

describe("a pico installed in a home", () => {
  const dirs: Array<string> = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });
  const homeWith = async (launch: string | undefined) => {
    const dir = await mkdtemp(join(tmpdir(), "desktop-installed-"));
    dirs.push(dir);
    if (launch !== undefined) {
      await mkdir(join(dir, "state"));
      await writeFile(join(dir, "state", "launch.json"), launch);
    }
    return dir;
  };

  it.each([
    ["names a current version", '{"current":"2027.102.0","previous":null}', true],
    ["has no launch.json", undefined, false],
    ["names no current version", '{"current":null,"previous":"2027.101.0"}', false],
    ["names none at all", "{}", false],
    ["has a current that is not a name", '{"current":5}', false],
    ["has a launch.json that is not JSON", "{", false],
  ])("is decided by state/launch.json: a home that %s", async (_title, launch, installed) => {
    expect(await picoInstalledIn(await homeWith(launch))).toBe(installed);
  });
});
