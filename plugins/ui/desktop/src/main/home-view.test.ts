import { describe, expect, it } from "@effect/vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "@usepico/ui-desktop/main";
import { appDir, fakeElectron } from "../../test/fake-electron.ts";
import { openHomeView } from "@usepico/ui-desktop/home-view";

const token = "a".repeat(43);

// A home whose pico/server says it listens on `port`, or on none.
const homeOn = (port: number | null) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "home-view-"));
  const serverDir = join(dir, "data/@usepico/server");
  mkdirSync(serverDir, { recursive: true });
  const listen = (next: number | null) => {
    if (next === null) rmSync(join(serverDir, "server.json"), { force: true });
    else writeFileSync(join(serverDir, "server.json"), JSON.stringify({ port: next, token }));
  };
  listen(port);
  return { dir, listen, done: () => rmSync(dir, { recursive: true, force: true }) };
};

const started = async (home: string) => {
  const electron = fakeElectron([]);
  await start(electron.parts, { argv: ["--home", home], env: {}, dir: appDir, platform: "darwin" });
  return electron;
};

const page = "app://pico";

describe("the view of a home", () => {
  it("opens a WebSocket from the page only to the port that server.json names at that moment", async () => {
    const home = homeOn(5001);
    try {
      const electron = await started(home.dir);
      const refused = (port: number, url = `ws://127.0.0.1:${port}/rpc`) =>
        electron.socket(url, page);
      expect([await refused(5001), await refused(6000)]).toStrictEqual([false, true]);
      home.listen(6000);
      expect([await refused(5001), await refused(6000)]).toStrictEqual([true, false]);
      expect([
        await refused(6000, "ws://localhost:6000/rpc"),
        await refused(6000, "wss://127.0.0.1:6000/rpc"),
        await refused(6000, "ws://192.168.0.9:6000/rpc"),
      ]).toStrictEqual([true, true, true]);
      home.listen(null);
      expect(await refused(6000)).toBe(true);
    } finally {
      home.done();
    }
  });

  it("opens a WebSocket from the page to port 80, which the URL leaves empty, and to no other port", async () => {
    const home = homeOn(80);
    try {
      const electron = await started(home.dir);
      expect([
        await electron.socket("ws://127.0.0.1:80/rpc", page),
        await electron.socket("ws://127.0.0.1/rpc", page),
        await electron.socket("ws://127.0.0.1:81/rpc", page),
      ]).toStrictEqual([false, false, true]);
    } finally {
      home.done();
    }
  });

  it("holds a frame of the page that shares its origin to the same port, and leaves a sandboxed frame alone", async () => {
    const home = homeOn(5001);
    try {
      const electron = await started(home.dir);
      const other = "ws://127.0.0.1:6000/";
      expect({
        sameOriginFrame: await electron.socket(other, page),
        sandboxedFrame: await electron.socket(other, "null"),
        sandboxedFrameToPico: await electron.socket("ws://127.0.0.1:5001/", "null"),
        noFrame: await electron.socket(other),
        noFrameToPico: await electron.socket("ws://127.0.0.1:5001/"),
      }).toStrictEqual({
        sameOriginFrame: true,
        sandboxedFrame: false,
        sandboxedFrameToPico: false,
        noFrame: true,
        noFrameToPico: false,
      });
    } finally {
      home.done();
    }
  });

  it("keeps the layout of each home apart by a partition of its own, the same for the same home, and one no home can get for the app opened with none", async () => {
    const a = homeOn(null);
    const b = homeOn(null);
    try {
      const partitions = await Promise.all(
        [a.dir, a.dir, b.dir, "--home"].map(async (home) => (await started(home)).partitions[0]),
      );
      const [first, again, second, none] = partitions.map((each) => each?.partition);
      expect(again).toBe(first);
      expect(second).not.toBe(first);
      expect(none).toBe("persist:no-home");
      expect([first, second]).toStrictEqual([
        expect.stringMatching(/^persist:home-[0-9a-f]{32}$/u),
        expect.stringMatching(/^persist:home-[0-9a-f]{32}$/u),
      ]);
    } finally {
      a.done();
      b.done();
    }
  });

  it("binds a second home on its own, with no state left by the first", async () => {
    const a = homeOn(5001);
    const b = homeOn(5002);
    try {
      const electron = fakeElectron([]);
      const window = electron.parts.openWindow({});
      const open = (dir: string) =>
        openHomeView(electron.parts, {
          window,
          home: { _tag: "Home", dir, isDefault: false },
          preload: "/preload.cjs",
          platform: "darwin",
          startsAgain: () => false,
          relaunch: () => {},
        });
      open(a.dir);
      open(b.dir);
      expect(electron.partitions.map(({ partition }) => partition)).toHaveLength(2);
      expect(new Set(electron.partitions.map(({ partition }) => partition)).size).toBe(2);
      expect(electron.views).toHaveLength(2);
    } finally {
      a.done();
      b.done();
    }
  });

  it("fills the window with the page, as its content area changes, and closes the page with the window", async () => {
    const electron = await started("/homes/a");
    expect(electron.bounds).toStrictEqual([{ x: 0, y: 0, width: 1024, height: 680 }]);
    electron.content.size = [1280, 720];
    electron.emit("bounds-changed");
    expect(electron.bounds).toStrictEqual([
      { x: 0, y: 0, width: 1024, height: 680 },
      { x: 0, y: 0, width: 1280, height: 720 },
    ]);
    electron.emit("closed");
    expect(electron.events).toContain("close view");
  });

  it("gives the page the focus when the window gets it", async () => {
    const electron = await started("/homes/a");
    electron.emit("focus");
    expect(electron.events).toContain("focus view");
  });
});
