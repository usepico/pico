// @effect-diagnostics globalDate:off
import { describe, expect, it, vi } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { start } from "@usepico/ui-desktop/main";
import { appDir, fakeElectron, blankLayer } from "../../../test/fake-electron.ts";

const homes = ["/homes/a", "/homes/b", "/homes/c"];

// The app started with --home, once for each home, on one user data folder. The last start is the one returned.
const startedOn = async (platform: NodeJS.Platform, ...given: ReadonlyArray<string>) => {
  let electron = fakeElectron([]);
  for (const home of given) {
    electron = fakeElectron([], undefined, electron.userData);
    await start(electron.parts, {
      argv: ["--home", home],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform,
    });
    electron.ready();
    await vi.waitFor(() => expect(savedHomesNow(electron.userData).current).toBe(home));
  }
  return electron;
};

// The list is written a moment after the change, so this waits for the file to say what is expected.
const savedHomes = (userData: string) => vi.waitFor(() => savedHomesNow(userData));
const savedHomesNow = (userData: string) => {
  const saved: {
    current: string | null;
    hosts: Array<{ key: string; routes: Array<{ home: string }> }>;
  } = JSON.parse(readFileSync(join(userData, "hosts.json"), "utf8"));
  return {
    current: saved.hosts.find(({ key }) => key === saved.current)?.routes[0]?.home,
    order: saved.hosts.map(({ routes }) => routes[0]?.home),
  };
};

const control = (position: number) => ({ code: `Digit${position}`, control: true });
const alt = (position: number) => ({ code: `Digit${position}`, alt: true });

describe("the hosts the window keeps", () => {
  it("adds each home given with --home to the list in order, shows the one given last, and opens on it with no argument", async () => {
    const electron = await startedOn("darwin", ...homes);
    expect(await savedHomes(electron.userData)).toStrictEqual({
      current: "/homes/c",
      order: homes,
    });
    const again = fakeElectron([], undefined, electron.userData);
    await start(again.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    expect(again.partitions).toHaveLength(1);
    expect(again.partitions[0]?.partition).toBe(electron.partitions[0]?.partition);
    expect((await savedHomes(electron.userData)).current).toBe("/homes/c");
  });

  it("keeps a view for each host visited, and shows the one asked for with the others hidden", async () => {
    // The list is a and b, and b is shown.
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    expect(electron.partitions).toHaveLength(1);
    // Only the host shown has a view, so the host already shown opens nothing.
    expect(electron.key(0, control(2))).toBe(true);
    expect(electron.partitions).toHaveLength(1);
    const shownBefore = electron.visibility.length;
    expect(electron.key(0, control(1))).toBe(true);
    expect(electron.partitions).toHaveLength(2);
    // It is added below the page on screen, which covers it until it has painted.
    expect(electron.additions.filter((place) => place !== undefined)).toStrictEqual([0, 0]);
    // The new page paints first, so the page on screen stays until then.
    expect(electron.visibility.length).toBe(shownBefore);
    electron.ready();
    expect(electron.visibility.slice(-2)).toStrictEqual(["hide view 0", "show view 1"]);
    expect(electron.events.at(-1)).toBe("focus view 1");
    expect(electron.key(1, control(2))).toBe(true);
    expect(electron.partitions).toHaveLength(2);
    expect(electron.visibility.slice(-2)).toStrictEqual(["hide view 1", "show view 0"]);
    expect((await savedHomes(electron.userData)).current).toBe("/homes/b");
  });

  it("takes the digit from the page also when there is no such host, and acts for a key held down only once", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    expect(electron.key(0, control(7))).toBe(true);
    expect(electron.key(0, control(9))).toBe(true);
    expect(electron.partitions).toHaveLength(1);
    electron.key(0, { ...control(1), isAutoRepeat: true });
    expect(electron.partitions).toHaveLength(1);
    electron.key(0, control(1));
    expect(electron.partitions).toHaveLength(2);
  });

  it.each([
    ["Control on a Mac", "darwin", control(2), true],
    ["Alt on a Mac", "darwin", alt(2), false],
    ["Alt on Windows", "win32", alt(2), true],
    ["Alt on Linux", "linux", alt(2), true],
    ["Control on Linux, which stays the tab key", "linux", control(2), false],
    ["Control on Windows, which stays the tab key", "win32", control(2), false],
    [
      "AltGr on Windows, reported as Control and Alt",
      "win32",
      { code: "Digit2", control: true, alt: true },
      false,
    ],
    ["Control and Alt on a Mac", "darwin", { code: "Digit2", control: true, alt: true }, false],
    ["Control with Shift", "darwin", { code: "Digit2", control: true, shift: true }, false],
    ["Control with Command", "darwin", { code: "Digit2", control: true, meta: true }, false],
    ["the digit of the numeric keypad", "darwin", { code: "Numpad2", control: true }, false],
    ["a letter", "darwin", { code: "KeyA", control: true }, false],
    ["the release of the key", "darwin", { ...control(2), type: "keyUp" }, false],
  ])("takes %s from the page: %s", async (_title, platform, input, taken) => {
    const electron = await startedOn(platform as NodeJS.Platform, "/homes/a");
    expect(electron.key(0, input)).toBe(taken);
  });

  it("reads the physical key, so that a layout whose digits need Shift still switches", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    expect(electron.key(0, { ...control(1), key: "&" })).toBe(true);
    expect(electron.partitions).toHaveLength(2);
  });

  it("keeps the window and the other pages when a page closes itself, and opens it again when its host is chosen, also the one that was shown", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    electron.key(0, control(1));
    electron.ready();
    electron.destroy(1);
    expect(electron.closes).toStrictEqual([]);
    expect(electron.partitions).toHaveLength(2);
    electron.key(0, control(1));
    expect(electron.partitions).toHaveLength(3);
    expect(electron.partitions[2]?.partition).toBe(electron.partitions[1]?.partition);
    electron.ready();
    expect(electron.visibility.at(-1)).toBe("show view 2");
  });

  it("closes the window when the last page is gone", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    electron.key(0, control(1));
    electron.ready();
    electron.destroy(0);
    expect(electron.closes).toStrictEqual([]);
    electron.destroy(1);
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("writes every page at a close, then closes each with its unload handlers", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    electron.key(0, control(1));
    electron.ready();
    expect(electron.emit("close")).toBe(true);
    for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
    expect(electron.events.filter((event) => event === "write page")).toHaveLength(2);
    expect(
      electron.events.filter((event) => event === "close view after beforeunload"),
    ).toHaveLength(2);
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("waits once, and not once for each page, when pages never answer the write at a close", async () => {
    const electron = await startedOn("darwin", ...homes.slice(0, 2));
    electron.key(0, control(1));
    electron.ready();
    electron.page.hangWrites = true;
    const began = Date.now();
    expect(electron.emit("close")).toBe(true);
    await vi.waitFor(() => expect(electron.closes).toStrictEqual(["close"]), {
      timeout: 5_000,
      interval: 50,
    });
    expect(Date.now() - began).toBeLessThan(4_500);
    expect(
      electron.events.filter((event) => event === "close view after beforeunload"),
    ).toHaveLength(2);
  });
});
