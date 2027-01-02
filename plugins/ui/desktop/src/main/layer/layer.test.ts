// @effect-diagnostics globalTimers:off
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { roomChannels } from "@usepico/ui-desktop/bridge";
import { type LayerState, layerChannels } from "@usepico/ui-desktop/layer-bridge";
import { start } from "@usepico/ui-desktop/main";
import { appDir, blankLayer, fakeElectron, item } from "../../../test/fake-electron.ts";

const homes = ["/homes/a", "/homes/b"];

// Two hosts in the list, the second shown. Their pages are views 0 for it and, once it is switched to, 1 for the first.
const running = async (platform: NodeJS.Platform = "darwin") => {
  let electron = fakeElectron([]);
  for (const [at, home] of homes.entries()) {
    electron = fakeElectron([], undefined, electron.userData);
    await start(electron.parts, {
      argv: ["--home", home],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform,
    });
    electron.ready();
    // The list is written a moment after the start, and the next start reads it.
    await vi.waitFor(() =>
      expect(
        JSON.parse(readFileSync(join(electron.userData, "hosts.json"), "utf8")).hosts,
      ).toHaveLength(at + 1),
    );
    await vi.waitFor(async () => {
      const state = (await electron.askLayer(layerChannels.state)) as LayerState;
      expect(state.current).not.toBeNull();
    });
  }
  return electron;
};

const stateOf = async (electron: Awaited<ReturnType<typeof running>>) =>
  (await electron.askLayer(layerChannels.state)) as LayerState;

const rgb = (value: number) => [value, value, value];
const colorsOf = (value: number) => ({
  sidebar: rgb(value),
  foreground: rgb(value),
  "muted-foreground": rgb(value),
  accent: rgb(value),
  popover: rgb(value),
  "popover-foreground": rgb(value),
  border: rgb(value),
  ring: rgb(value),
  destructive: rgb(value),
});

describe("the app's own page", () => {
  it("is opened above the first host's view, and tells the page the hosts, the host shown and the platform", async () => {
    const electron = await running();
    expect(electron.layers).toHaveLength(1);
    expect(electron.layerPreloads[0]?.endsWith(".cjs")).toBe(true);
    expect(electron.layerPreloads[0]).not.toBe(electron.partitions[0]?.preload);
    const state = await stateOf(electron);
    expect(state.hosts.map(({ name }) => name.length > 0)).toStrictEqual([true, true]);
    expect(state.hosts.map(({ hostId }) => hostId)).toStrictEqual([null, null]);
    expect(state.current).toBe(state.hosts[1]?.key);
    expect(state).toMatchObject({
      problem: null,
      saveFailure: null,
      colors: null,
      strip: false,
      platform: "darwin",
    });
  });

  it("tells the page the hosts of a list that no start changed", async () => {
    const before = await running();
    const electron = fakeElectron([], undefined, before.userData);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/none" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    const state = await stateOf(electron);
    expect(state.hosts).toHaveLength(2);
    expect(state.current).toBe(state.hosts[1]?.key);
  });

  it("covers only the name while closed, and the whole window while its menu is open, and gives the keys back to the page when it closes", async () => {
    const electron = await running();
    await electron.askLayer(layerChannels.size, { right: 180, room: 140 });
    expect(electron.layers[0]?.bounds.at(-1)).toStrictEqual({ x: 0, y: 0, width: 180, height: 44 });
    await electron.askLayer(layerChannels.opening, true);
    expect(electron.layers[0]?.bounds.at(-1)).toStrictEqual({
      x: 0,
      y: 0,
      width: 1024,
      height: 680,
    });
    expect(electron.events.at(-1)).toBe("focus layer");
    // The window getting the focus leaves the keys to the menu.
    electron.emit("focus");
    expect(electron.events.at(-1)).toBe("focus layer");
    await electron.askLayer(layerChannels.opening, false);
    expect(electron.layers[0]?.bounds.at(-1)).toStrictEqual({ x: 0, y: 0, width: 180, height: 44 });
    expect(electron.events.at(-1)).toBe("focus view");
  });

  it("answers a page that asks for its room, when the name has been measured, and tells the pages the room again when it changes", async () => {
    const electron = await running();
    const asked = electron.hostAsks(0, roomChannels.room);
    await electron.askLayer(layerChannels.size, { right: 180, room: 140 });
    expect(await asked).toStrictEqual({ start: 140, end: 0 });
    await electron.askLayer(layerChannels.size, { right: 220, room: 180 });
    expect(electron.hostSent.at(-1)).toStrictEqual({
      at: 0,
      channel: roomChannels.roomChanged,
      args: [{ start: 180, end: 0 }],
    });
  });

  it("answers no room to a frame of the page that is not the page, and refuses the sizes that are not numbers of pixels", async () => {
    const electron = await running();
    expect(await electron.hostAsks(0, roomChannels.room, {})).toStrictEqual({ start: 0, end: 0 });
    for (const size of [
      { right: -1, room: 1 },
      { right: "9", room: 1 },
      { right: 20_000, room: 1 },
      null,
      {},
    ])
      await expect(electron.askLayer(layerChannels.size, size)).rejects.toThrow();
    await expect(
      electron.askLayerFrom(layerChannels.size, {}, { right: 1, room: 1 }),
    ).rejects.toThrow();
  });

  it("gives a page that says it leaves no room a strip of its own and sits below it, and a page that says it does none", async () => {
    const electron = await running();
    await electron.askLayer(layerChannels.size, { right: 180, room: 140 });
    electron.hostSends(0, roomChannels.says, { start: false, end: false });
    expect((await stateOf(electron)).strip).toBe(true);
    expect(electron.layers[0]?.bounds.at(-1)).toStrictEqual({
      x: 0,
      y: 0,
      width: 1024,
      height: 44,
    });
    expect(electron.bounds.at(-1)).toStrictEqual({ x: 0, y: 44, width: 1024, height: 636 });
    expect(await electron.hostAsks(0, roomChannels.room)).toStrictEqual({ start: 0, end: 0 });
    electron.hostSends(0, roomChannels.says, { start: true, end: true });
    expect(electron.bounds.at(-1)).toStrictEqual({ x: 0, y: 0, width: 1024, height: 680 });
  });

  it("takes the colors of the page on screen as numbers, and nothing else", async () => {
    const electron = await running();
    electron.hostSends(0, roomChannels.colors, colorsOf(10));
    expect((await stateOf(electron)).colors).toStrictEqual(colorsOf(10));
    for (const bad of [
      { ...colorsOf(1), sidebar: "red; background: url(x)" },
      { ...colorsOf(1), sidebar: [0, 0, 256] },
      { ...colorsOf(1), sidebar: [0.5, 1, 1] },
      { ...colorsOf(1), sidebar: [0, 0] },
      { ...colorsOf(1), extra: rgb(1) },
      { ...colorsOf(1), ring: undefined },
      "sidebar: red",
      null,
    ])
      electron.hostSends(0, roomChannels.colors, bad);
    expect((await stateOf(electron)).colors).toStrictEqual(colorsOf(10));
    electron.hostSends(0, roomChannels.colors, colorsOf(20), {});
    expect((await stateOf(electron)).colors).toStrictEqual(colorsOf(10));
  });

  it("wears the colors of the page that is shown, and the default ones for a page that sent none", async () => {
    const electron = await running();
    electron.hostSends(0, roomChannels.colors, colorsOf(10));
    electron.key(0, { code: "Digit1", control: true });
    electron.ready();
    expect((await stateOf(electron)).colors).toBeNull();
    electron.hostSends(1, roomChannels.colors, colorsOf(30));
    expect((await stateOf(electron)).colors).toStrictEqual(colorsOf(30));
  });

  it("takes the zoom of the page on screen, in its size and its room", async () => {
    const electron = await running();
    await electron.askLayer(layerChannels.size, { right: 200, room: 160 });
    electron.zoomed(0, 1.5);
    expect(electron.layers[0]?.zooms.at(-1)).toBe(1.5);
    expect(electron.layers[0]?.bounds.at(-1)).toStrictEqual({ x: 0, y: 0, width: 300, height: 66 });
    expect((await stateOf(electron)).windowWidth).toBe(683);
    expect(electron.hostSent.at(-1)?.args).toStrictEqual([{ start: 160, end: 0 }]);
  });

  it("switches to the host chosen in its menu after the menu closed, and only when the page itself chooses", async () => {
    const electron = await running();
    const state = await stateOf(electron);
    await electron.askLayer(layerChannels.opening, true);
    await electron.askLayer(layerChannels.choose, state.hosts[0]?.key);
    expect(
      electron.layers[0]?.sent.filter(({ channel }) => channel === layerChannels.menu).at(-1),
    ).toStrictEqual({ channel: layerChannels.menu, args: ["close"] });
    expect(electron.partitions).toHaveLength(2);
    await expect(
      electron.askLayerFrom(layerChannels.choose, {}, state.hosts[0]?.key),
    ).rejects.toThrow();
    await electron.askLayer(layerChannels.choose, "persist:home-none");
    expect(electron.partitions).toHaveLength(2);
  });

  it("opens and closes its menu by the menu key, and closes it before a digit key switches", async () => {
    const electron = await running();
    const menu = () =>
      electron.layers[0]?.sent.filter(({ channel }) => channel === layerChannels.menu).at(-1)
        ?.args[0];
    expect(electron.key(0, { code: "Digit0", control: true })).toBe(true);
    expect(menu()).toBe("open");
    await electron.askLayer(layerChannels.opening, true);
    expect(electron.layerKey({ code: "Digit0", control: true })).toBe(true);
    expect(menu()).toBe("close");
    await electron.askLayer(layerChannels.opening, true);
    expect(electron.layerKey({ code: "Digit1", control: true })).toBe(true);
    expect(menu()).toBe("close");
    expect(electron.layers[0]?.bounds.at(-1)?.height).toBe(44);
    expect(electron.partitions).toHaveLength(2);
  });

  it("does not take Alt and 0 on a Mac, nor Control and 0 on Linux, from the page", async () => {
    const mac = await running("darwin");
    expect(mac.key(0, { code: "Digit0", alt: true })).toBe(false);
    const linux = await running("linux");
    expect(linux.key(0, { code: "Digit0", control: true })).toBe(false);
    expect(linux.key(0, { code: "Digit0", alt: true })).toBe(true);
  });

  it("acts with the menu's zoom, reload and developer tools on the page on screen, and takes its zoom over", async () => {
    const view = {
      items: [
        item({
          role: "viewmenu",
          type: "submenu",
          label: "View",
          submenu: {
            items: [
              item({
                role: "reload",
                type: "normal",
                label: "Reload",
                accelerator: "CommandOrControl+R",
              }),
              item({
                role: "zoomin",
                type: "normal",
                label: "Zoom In",
                accelerator: "CommandOrControl+Plus",
              }),
              item({ role: "toggledevtools", type: "normal", label: "Toggle Developer Tools" }),
            ],
          } as Electron.Menu,
        }),
      ],
    } as Electron.Menu;
    const electron = fakeElectron([], view);
    await start(electron.parts, {
      argv: ["--home", "/homes/a"],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    electron.ready();
    const [[{ submenu = [] } = {}] = []] = electron.installed;
    const [reload, zoomIn, tools] = submenu as ReadonlyArray<Electron.MenuItemConstructorOptions>;
    expect(zoomIn).toMatchObject({ label: "Zoom In", accelerator: "CommandOrControl+Plus" });
    expect(zoomIn?.role).toBeUndefined();
    await electron.askLayer(layerChannels.opening, true);
    zoomIn?.click?.(item({}), undefined, {} as Electron.KeyboardEvent);
    reload?.click?.(item({}), undefined, {} as Electron.KeyboardEvent);
    tools?.click?.(item({}), undefined, {} as Electron.KeyboardEvent);
    expect(
      electron.events.filter(
        (event) =>
          event.startsWith("zoom") || event.includes("reload") || event.includes("developer"),
      ),
    ).toStrictEqual(["zoom 0.5", "reload", "toggle developer tools"]);
    expect(electron.layers[0]?.zooms.at(-1)).toBeCloseTo(1.2 ** 0.5);
  });

  it("says that the hosts could not be read, with the path and why, and leaves the file as it was", async () => {
    const first = await running();
    const file = join(first.userData, "hosts.json");
    writeFileSync(file, "{");
    const electron = fakeElectron([], undefined, first.userData);
    await start(electron.parts, {
      argv: ["--home", "/homes/c"],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    electron.ready();
    const state = await stateOf(electron);
    const shown = file.startsWith(homedir()) ? `~${file.slice(homedir().length)}` : file;
    expect(state).toMatchObject({
      hosts: [],
      problem: `pico could not read its hosts from ${shown}: the file is damaged. Fix or delete it, then open pico again.`,
    });
    electron.secondStart({ home: "/homes/d", background: true });
    await vi.waitFor(() => expect(electron.partitions).toHaveLength(2));
    await new Promise((done) => setTimeout(done, 50));
    expect(readFileSync(file, "utf8")).toBe("{");
  });

  it("says that the hosts could not be saved, with the path and why, and switches all the same", async () => {
    const first = await running();
    const file = join(first.userData, "hosts.json");
    chmodSync(file, 0o444);
    const electron = fakeElectron([], undefined, first.userData);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/none" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    electron.ready();
    electron.key(0, { code: "Digit1", control: true });
    expect(electron.partitions).toHaveLength(2);
    await vi.waitFor(async () => expect((await stateOf(electron)).saveFailure).not.toBeNull());
    expect((await stateOf(electron)).saveFailure).toMatch(
      /^pico could not save its hosts to .*hosts\.json: permission denied\.$/u,
    );
  });

  it("tells the page where the pico of a host listens once the host's page opened its WebSocket, and not for a sandboxed frame", async () => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "layer-home-"));
    mkdirSync(join(home, "data/@usepico/server"), { recursive: true });
    writeFileSync(
      join(home, "data/@usepico/server/server.json"),
      JSON.stringify({ port: 5001, token: "t".repeat(43) }),
    );
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: ["--home", home],
      env: {},
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    electron.ready();
    expect((await stateOf(electron)).endpoints).toStrictEqual([]);
    await electron.socket("ws://127.0.0.1:5001/", "null");
    await electron.socket("ws://127.0.0.1:6000/", "app://pico");
    // The endpoint is read from the file a moment after the socket is judged.
    await new Promise((done) => setTimeout(done, 100));
    expect((await stateOf(electron)).endpoints).toStrictEqual([]);
    await electron.socket("ws://127.0.0.1:5001/", "app://pico");
    await vi.waitFor(async () => {
      const state = await stateOf(electron);
      expect(state.endpoints).toStrictEqual([
        { key: state.current, port: 5001, token: "t".repeat(43) },
      ]);
    });
  });

  it("saves the id a host's pico gave, also a different one than was saved, and takes nothing else", async () => {
    const electron = await running();
    const state = await stateOf(electron);
    const [first, second] = state.hosts;
    const id = (digit: string) => digit.repeat(64);
    const saved = () =>
      JSON.parse(readFileSync(join(electron.userData, "hosts.json"), "utf8")).hosts.map(
        (host: { hostId: string | null }) => host.hostId,
      );
    await electron.askLayer(layerChannels.hostId, first?.key, id("a"));
    await vi.waitFor(() => expect(saved()).toStrictEqual([id("a"), null]));
    expect((await stateOf(electron)).hosts.map((host) => host.hostId)).toStrictEqual([
      id("a"),
      null,
    ]);
    await electron.askLayer(layerChannels.hostId, first?.key, id("b"));
    await vi.waitFor(() => expect(saved()).toStrictEqual([id("b"), null]));
    for (const bad of [
      [first?.key, "abc"],
      [first?.key, id("A")],
      [first?.key, 5],
      ["persist:none", id("c")],
      [undefined, id("c")],
    ])
      await electron.askLayer(layerChannels.hostId, ...bad);
    await expect(
      electron.askLayerFrom(layerChannels.hostId, {}, second?.key, id("d")),
    ).rejects.toThrow();
    await new Promise((done) => setTimeout(done, 50));
    expect(saved()).toStrictEqual([id("b"), null]);
  });
});
