// @vitest-environment happy-dom
import { Database } from "bun:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { type ClientStore, clientStore, type SqlDriver } from "@usepico/renderer";
import { fakeDaemon, sha256, shown, snapshot } from "../test/daemon.tsx";
import { sqliteDriver } from "../test/sqlite.ts";

const root = { action: "acme/app/root", input: {} };
const screens: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const screen of screens.splice(0)) screen.unmount();
});

// A counter that starts at the value it saved, and saves one more on each press.
const counter = (label: string) => `module.exports.Counter = function (props, host) {
  let count = host.saved ?? 0;
  const draw = () => host.render({ t: "Pressable", p: { onPress: { event: "press" }, label: "${label}" }, c: ["${label}: " + count] });
  draw();
  return {
    update: () => {},
    result: () => {},
    dispatch: () => { count++; host.save(count); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

// Renders, in its first render and never again, what host.saved held when it mounted; on each
// press it saves the next value its props list, and renders the press's number and host.saved as it
// reads after the save.
const shower = `module.exports.Show = function (props, host) {
  let next = 0;
  host.render({ t: "Pressable", p: { onPress: { event: "press" }, label: "show" }, c: ["first render: " + JSON.stringify(host.saved)] });
  return {
    update: () => {},
    result: () => {},
    dispatch: () => {
      const value = props.saves[next++];
      const made = {
        function: () => () => 1,
        cycle: () => { const a = {}; a.a = a; return a; },
        bigint: () => 10n,
        NaN: () => NaN,
        undefined: () => undefined,
        "inner undefined": () => ({ a: undefined }),
        toJSON: () => ({ a: 1, toJSON: () => 5 }),
        date: () => new Date(0),
        "throwing getter": () => ({ get a() { throw new Error("no a"); } }),
        "getter to bigint": () => { let reads = 0; return { get a() { return reads++ === 0 ? 1 : 10n; } }; },
        "getter to undefined": () => { let reads = 0; return { get a() { return reads++ === 0 ? 1 : undefined; } }; },
        "proxy with toJSON": () => ({ proxy: new Proxy({ a: 1 }, { get: (target, key, receiver) => key === "toJSON" ? () => () => 1 : Reflect.get(target, key, receiver) }) }),
      }[value];
      host.save(made === undefined ? value : made());
      host.render({ t: "Pressable", p: { onPress: { event: "press" }, label: "show" }, c: ["after save " + next + ": " + JSON.stringify(host.saved)] });
    },
    resize: () => {},
    dispose: () => {},
  };
};`;

const database = () => new Database(":memory:", { strict: true });

// A Device node of the given plugin's code, which the plugin serves from <plugin>/device.
const device = (plugin: string, sha: string, name: string, props: object = {}) => ({
  t: "Device",
  p: {
    module: { sha256: sha, fetch: { action: `${plugin}/device`, input: { sha256: sha } } },
    export: name,
    props,
  },
});

// A daemon that serves each source by its SHA-256, and a window over the given store that shows
// the nodes once it subscribed.
const launch = async (
  store: ClientStore,
  sources: ReadonlyArray<string>,
  nodes: (shas: ReadonlyArray<string>) => ReadonlyArray<unknown>,
) => {
  const shas = await Promise.all(sources.map(sha256));
  const serve = (input: unknown) => {
    const at = shas.findIndex(
      (sha) => typeof input === "object" && input !== null && Reflect.get(input, "sha256") === sha,
    );
    const source = sources[at];
    return source === undefined
      ? { _tag: "Failure" as const, error: "no such code" }
      : { _tag: "Success" as const, output: source };
  };
  const daemon = fakeDaemon({
    "acme/keep/device": serve,
    "acme/other/device": serve,
  });
  const screen = shown([root], daemon.client, store);
  screens.push(screen);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  const show = (shown: ReadonlyArray<unknown>) => daemon.send(root.action, snapshot(...shown));
  show(nodes(shas));
  return { screen, shas, show };
};

const press = async (
  screen: ReturnType<typeof shown>,
  label: string,
  times: number,
  shows: (pressed: number) => string,
) => {
  for (let pressed = 1; pressed <= times; pressed++) {
    const button = screen.container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (button === null) throw new Error(`no button labelled ${label}`);
    button.click();
    await vi.waitFor(() => expect(screen.text()).toContain(shows(pressed)));
  }
};

const rowsOf = (driver: ReturnType<typeof sqliteDriver>) =>
  driver.db.query("SELECT plugin, export, value FROM device_state ORDER BY plugin").all();

it("gives a component the value its plugin saved for that export on this device after a relaunch, even from a new version of its code, and nothing to another plugin's", async () => {
  const db = database();
  const first = sqliteDriver(db);
  const before = await launch(clientStore(first), [counter("keep"), counter("other")], (shas) => [
    device("acme/keep", shas[0] ?? "", "Counter"),
    device("acme/other", shas[1] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(before.screen.text()).toBe("keep: 0other: 0"));
  await press(before.screen, "keep", 3, (count) => `keep: ${count}`);
  await press(before.screen, "other", 2, (count) => `other: ${count}`);
  await vi.waitFor(() =>
    expect(rowsOf(first)).toStrictEqual([
      { plugin: "acme/keep", export: "Counter", value: "3" },
      { plugin: "acme/other", export: "Counter", value: "2" },
    ]),
  );
  before.screen.unmount();

  const after = await launch(
    clientStore(sqliteDriver(db)),
    [counter("keep v2"), counter("other")],
    (shas) => [
      device("acme/keep", shas[0] ?? "", "Counter"),
      device("acme/other", shas[1] ?? "", "Counter"),
    ],
  );
  await vi.waitFor(() => expect(after.screen.text()).toBe("keep v2: 3other: 2"));
  expect(after.shas[0]).not.toBe(before.shas[0]);

  const fresh = await launch(clientStore(sqliteDriver(database())), [counter("keep")], (shas) => [
    device("acme/keep", shas[0] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(fresh.screen.text()).toBe("keep: 0"));
});

it("keeps the count of the plugin whose Counter was pressed after a relaunch, and leaves the other plugin's Counter at 0", async () => {
  const db = database();
  const sources = [counter("keep"), counter("other")];
  const both = (shas: ReadonlyArray<string>) => [
    device("acme/keep", shas[0] ?? "", "Counter"),
    device("acme/other", shas[1] ?? "", "Counter"),
  ];
  const first = sqliteDriver(db);
  const before = await launch(clientStore(first), sources, both);
  await vi.waitFor(() => expect(before.screen.text()).toBe("keep: 0other: 0"));
  await press(before.screen, "other", 2, (count) => `other: ${count}`);
  await vi.waitFor(() =>
    expect(rowsOf(first)).toStrictEqual([{ plugin: "acme/other", export: "Counter", value: "2" }]),
  );
  before.screen.unmount();

  const after = await launch(clientStore(sqliteDriver(db)), sources, both);
  await vi.waitFor(() => expect(after.screen.text()).toBe("keep: 0other: 2"));
});

it("gives a Device the value of the plugin that now serves its code, and saves there", async () => {
  const driver = sqliteDriver();
  const store = clientStore(driver);
  (await store.saved({ plugin: "acme/keep", export: "Counter" })).save(1);
  (await store.saved({ plugin: "acme/other", export: "Counter" })).save(2);
  const { screen, shas, show } = await launch(store, [counter("count")], (all) => [
    device("acme/keep", all[0] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("count: 1"));
  show([device("acme/other", shas[0] ?? "", "Counter")]);
  await vi.waitFor(() => expect(screen.text()).toBe("count: 2"));
  await press(screen, "count", 1, () => "count: 3");
  await vi.waitFor(() =>
    expect(rowsOf(driver)).toStrictEqual([
      { plugin: "acme/keep", export: "Counter", value: "1" },
      { plugin: "acme/other", export: "Counter", value: "3" },
    ]),
  );
});

it("keeps one value per export of a plugin", async () => {
  const two = `${counter("one")}\nmodule.exports.One = module.exports.Counter;\n${counter("two").replace("Counter", "Two")}`;
  const driver = sqliteDriver();
  const { screen } = await launch(clientStore(driver), [two], (shas) => [
    device("acme/keep", shas[0] ?? "", "One"),
    device("acme/keep", shas[0] ?? "", "Two"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("one: 0two: 0"));
  await press(screen, "two", 2, (count) => `two: ${count}`);
  await vi.waitFor(() =>
    expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Two", value: "2" }]),
  );
});

it("gives a component that never saved undefined, and the saved value on its first render", async () => {
  const db = database();
  const first = await launch(clientStore(sqliteDriver(db)), [shower], (shas) => [
    device("acme/keep", shas[0] ?? "", "Show", { saves: [{ tabs: ["a", "b"], at: 1 }] }),
  ]);
  await vi.waitFor(() => expect(first.screen.text()).toBe("first render: undefined"));
  await press(first.screen, "show", 1, () => 'after save 1: {"tabs":["a","b"],"at":1}');
  first.screen.unmount();

  const next = await launch(clientStore(sqliteDriver(db)), [shower], (shas) => [
    device("acme/keep", shas[0] ?? "", "Show", { saves: [] }),
  ]);
  await vi.waitFor(() =>
    expect(next.screen.text()).toBe('first render: {"tabs":["a","b"],"at":1}'),
  );
});

it("saves no value that is not JSON, keeps the one before, and keeps the Device running", async () => {
  const notJson = [
    "function",
    "cycle",
    "bigint",
    "NaN",
    "undefined",
    "inner undefined",
    "toJSON",
    "date",
    "throwing getter",
  ];
  const db = database();
  const driver = sqliteDriver(db);
  const { screen } = await launch(clientStore(driver), [shower], (shas) => [
    device("acme/keep", shas[0] ?? "", "Show", { saves: [7, ...notJson] }),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("first render: undefined"));
  await press(screen, "show", 1 + notJson.length, (pressed) => `after save ${pressed}: 7`);
  await vi.waitFor(() =>
    expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Show", value: "7" }]),
  );
});

it("saves a value with getters or proxies as each part read once, the same in the Device and on disk", async () => {
  const driver = sqliteDriver();
  const { screen } = await launch(clientStore(driver), [shower], (shas) => [
    device("acme/keep", shas[0] ?? "", "Show", {
      saves: [7, "getter to undefined", "proxy with toJSON", "getter to bigint"],
    }),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("first render: undefined"));
  const saves = ["7", '{"a":1}', '{"proxy":{"a":1}}', '{"a":1}'];
  for (const [at, text] of saves.entries()) {
    await press(screen, "show", 1, () => `after save ${at + 1}: ${text}`);
    await vi.waitFor(() =>
      expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Show", value: text }]),
    );
  }
});

// A driver whose writes wait until the test opens the gate.
const heldWrites = (driver: SqlDriver) => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const held: SqlDriver = {
    rows: async (sql, params) => {
      if (sql.startsWith("INSERT INTO device_state")) await gate;
      return driver.rows(sql, params);
    },
    values: driver.values,
  };
  return { held, open };
};

it("gives a Device that mounts again in the same session the value it saved before SQLite has it", async () => {
  const driver = sqliteDriver();
  const { held, open } = heldWrites(driver);
  const { screen, shas, show } = await launch(clientStore(held), [counter("keep")], (all) => [
    device("acme/keep", all[0] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("keep: 0"));
  await press(screen, "keep", 2, (count) => `keep: ${count}`);
  show(["gone"]);
  await vi.waitFor(() => expect(screen.text()).toBe("gone"));
  show([device("acme/keep", shas[0] ?? "", "Counter")]);
  await vi.waitFor(() => expect(screen.text()).toBe("keep: 2"));
  expect(rowsOf(driver)).toStrictEqual([]);
  open();
  await vi.waitFor(() =>
    expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Counter", value: "2" }]),
  );
});

const burst = `module.exports.Burst = function (props, host) {
  host.render({ t: "Pressable", p: { onPress: { event: "press" }, label: "burst" }, c: ["burst"] });
  return {
    update: () => {},
    result: () => {},
    dispatch: () => { host.save(1); host.save(2); host.save(3); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("writes the saves in the order the Device made them, so the last one stays", async () => {
  const driver = sqliteDriver();
  // Each write waits for the test, which lets the latest waiting write through first, so writes
  // that ran at once would land last first.
  const waiting: Array<() => void> = [];
  let written = 0;
  const held: SqlDriver = {
    rows: async (sql, params) => {
      if (!sql.startsWith("INSERT INTO device_state")) return driver.rows(sql, params);
      await new Promise<void>((resolve) => waiting.push(resolve));
      const rows = await driver.rows(sql, params);
      written += 1;
      return rows;
    },
    values: driver.values,
  };
  const { screen } = await launch(clientStore(held), [burst], (shas) => [
    device("acme/keep", shas[0] ?? "", "Burst"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("burst"));
  screen.container.querySelector<HTMLElement>('[aria-label="burst"]')?.click();
  for (let release = 1; release <= 3; release++) {
    await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    waiting.pop()?.();
    await vi.waitFor(() => expect(written).toBe(release));
  }
  expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Burst", value: "3" }]);
});

it("gives a Device the latest save of its export even when its own read of the database lands after that save", async () => {
  const driver = sqliteDriver();
  // Lets the first read of device_state through and holds the second until the test opens it.
  let reads = 0;
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const held: SqlDriver = {
    rows: async (sql, params) => {
      if (sql.startsWith("SELECT value FROM device_state") && ++reads === 2) await gate;
      return driver.rows(sql, params);
    },
    values: driver.values,
  };
  const { screen } = await launch(clientStore(held), [counter("keep")], (shas) => [
    device("acme/keep", shas[0] ?? "", "Counter"),
    device("acme/keep", shas[0] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("keep: 0"));
  await press(screen, "keep", 1, () => "keep: 1");
  open();
  await vi.waitFor(() => expect(screen.text()).toBe("keep: 1keep: 1"));
  await vi.waitFor(() =>
    expect(rowsOf(driver)).toStrictEqual([{ plugin: "acme/keep", export: "Counter", value: "1" }]),
  );
});

it("shows a Device with nothing saved when the database fails", async () => {
  const failing: SqlDriver = {
    rows: () => Promise.reject(new Error("disk I/O error")),
    values: () => Promise.reject(new Error("disk I/O error")),
  };
  const { screen } = await launch(clientStore(failing), [counter("keep")], (shas) => [
    device("acme/keep", shas[0] ?? "", "Counter"),
  ]);
  await vi.waitFor(() => expect(screen.text()).toBe("keep: 0"));
  await press(screen, "keep", 1, (count) => `keep: ${count}`);
});
