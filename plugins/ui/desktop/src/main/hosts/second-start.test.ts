// @effect-diagnostics globalTimers:off
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { start } from "@usepico/ui-desktop/main";
import { appDir, fakeElectron, blankLayer } from "../../../test/fake-electron.ts";

const homes = ["/homes/a", "/homes/b", "/homes/c"];

const running = async (argv: ReadonlyArray<string>, switches: ReadonlyArray<string> = []) => {
  const electron = fakeElectron(switches);
  await start(electron.parts, {
    argv: [...argv],
    env: {},
    dir: appDir,
    layer: blankLayer,
    platform: "linux",
  });
  electron.ready();
  return electron;
};

const saved = (userData: string) => {
  const file: {
    current: string | null;
    hosts: Array<{ key: string; routes: Array<{ home: string }> }>;
  } = JSON.parse(readFileSync(join(userData, "hosts.json"), "utf8"));
  return {
    current: file.hosts.find(({ key }) => key === file.current)?.routes[0]?.home,
    order: file.hosts.map(({ routes }) => routes[0]?.home),
  };
};

describe("an app started while another one runs", () => {
  it("tells the running one the absolute home it resolved itself and whether it was given --background, then quits without opening a window", async () => {
    const electron = fakeElectron(["background"]);
    electron.lock.granted = false;
    await start(electron.parts, {
      argv: ["--home", "relative/home"],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform: "linux",
    });
    expect(electron.lockRequests).toStrictEqual([
      { home: resolve("relative/home"), background: true },
    ]);
    expect(electron.events).toStrictEqual(["quit"]);
    expect(electron.windows).toStrictEqual([]);
    expect(electron.registered).toStrictEqual([]);
  });

  it("names no home when it was given none, whatever PICO_HOME says", async () => {
    const electron = fakeElectron([]);
    electron.lock.granted = false;
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/x" },
      dir: appDir,
      layer: blankLayer,
      platform: "linux",
    });
    expect(electron.lockRequests).toStrictEqual([{ home: null, background: false }]);
  });
});

describe("the app that runs when another is started", () => {
  it("shows the home it is given, added to its list, and comes to the front", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    electron.minimized.is = true;
    electron.secondStart({ home: homes[1], background: false });
    await vi.waitFor(() =>
      expect(saved(electron.userData)).toStrictEqual({
        current: homes[1],
        order: [homes[0], homes[1]],
      }),
    );
    expect(electron.windows).toHaveLength(1);
    expect(electron.partitions).toHaveLength(2);
    expect(electron.events.slice(-3)).toStrictEqual(["restore window", "show", "focus window"]);
  });

  it("stays where it is when the second start has --background, and still shows the home", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    const before = electron.events.length;
    electron.secondStart({ home: homes[1], background: true });
    await vi.waitFor(() => expect(electron.partitions).toHaveLength(2));
    expect(electron.events.slice(before)).toStrictEqual([]);
  });

  it("only comes to the front when the second start has no --home", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    electron.secondStart({ home: null, background: false });
    await vi.waitFor(() => expect(electron.events.at(-1)).toBe("focus window"));
    expect(electron.partitions).toHaveLength(1);
    expect(saved(electron.userData).order).toStrictEqual([homes[0]]);
  });

  it("shows a home already in its list without adding it again", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    electron.secondStart({ home: homes[1], background: true });
    await vi.waitFor(() => expect(saved(electron.userData).current).toBe(homes[1]));
    electron.secondStart({ home: homes[0], background: true });
    await vi.waitFor(() => expect(saved(electron.userData).current).toBe(homes[0]));
    expect(saved(electron.userData).order).toStrictEqual([homes[0], homes[1]]);
  });

  it("ignores what is not a second start", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    electron.secondStart({ home: 5 });
    electron.secondStart({ home: ["/homes/c"], background: true });
    electron.secondStart("--home /x");
    electron.secondStart(undefined);
    await new Promise((done) => setTimeout(done, 20));
    expect(electron.partitions).toHaveLength(1);
    expect(electron.events.at(-1)).not.toBe("focus window");
  });

  it("leaves a whole list of every home when several second starts arrive at once", async () => {
    const electron = await running(["--home", homes[0] ?? ""]);
    for (const home of [...homes.slice(1), "/homes/d", "/homes/e"])
      electron.secondStart({ home, background: true });
    await vi.waitFor(() =>
      expect(saved(electron.userData).order).toStrictEqual([...homes, "/homes/d", "/homes/e"]),
    );
    expect(saved(electron.userData).current).toBe("/homes/e");
  });
});

describe("an app that starts again for new window code", () => {
  it("passes the arguments it got and the flag once, however many times it starts again", async () => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "relaunch-home-"));
    try {
      const desktop = join(home, "page", "0123456789ab", "desktop");
      mkdirSync(desktop, { recursive: true });
      writeFileSync(join(desktop, "index.html"), "<p>the page</p>");
      writeFileSync(join(desktop, "main.js"), "// other window code");
      writeFileSync(join(desktop, "preload.cjs"), "// other preload");
      writeFileSync(join(desktop, "layer-preload.cjs"), "// the layer preload script");
      writeFileSync(
        join(home, "page", "current.json"),
        JSON.stringify({ page: "0123456789ab", plugins: [], previous: null, pid: 1 }),
      );
      writeFileSync(
        join(home, "page", "0123456789ab", "page.json"),
        JSON.stringify({
          id: "0123456789ab",
          version: "1",
          shells: {
            desktop: [{ path: "index.html", sha256: "x", size: 1, type: "text/html" }],
            phone: [],
          },
          code: { desktop: [], phone: [] },
        }),
      );
      let argv = ["/usr/bin/electron", "--user-data-dir=/u", "--home", home];
      const seen: Array<string> = [];
      for (let time = 0; time < 3; time += 1) {
        const electron = fakeElectron(["background"]);
        await start(electron.parts, {
          argv,
          env: {},
          dir: appDir,
          layer: blankLayer,
          platform: "linux",
        });
        await electron.fetch("/index.html");
        const relaunch = electron.events.find((event) => event.startsWith("relaunch"));
        seen.push(relaunch ?? "none");
        argv = ["/usr/bin/electron", ...(relaunch ?? "").split(" ").slice(1)];
      }
      const expected = `relaunch --user-data-dir=/u --home ${home} --pico-relaunched`;
      expect(seen).toStrictEqual([expected, expected, expected]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
