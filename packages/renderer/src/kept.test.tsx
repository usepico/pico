// @vitest-environment happy-dom
import { Database } from "bun:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { type Call } from "@usepico/ui-api";
import { type ClientStore, clientStore, type SqlDriver } from "@usepico/renderer";
import { drag } from "@usepico/renderer/drag";
import { makeRelay } from "@usepico/renderer/testing";
import { fakeDaemon, sha256, shown, snapshot } from "../test/daemon.tsx";
import { hold, release } from "../test/dragging.tsx";
import { button } from "../test/recording.tsx";
import { sqliteDriver } from "../test/sqlite.ts";

const root = { action: "acme/app/root", input: {} };
const screens: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const screen of screens.splice(0)) screen.unmount();
});

const database = () => new Database(":memory:", { strict: true });

// A window over the database with the given client, as a launch of the shell opens one.
const launch = (
  db: Database,
  client: Parameters<typeof shown>[1],
  roots: ReadonlyArray<Call> = [root],
  driver: SqlDriver = sqliteDriver(db),
  limits?: Parameters<typeof clientStore>[1],
  kit?: Parameters<typeof shown>[3],
) => {
  const screen = shown(roots, client, clientStore(driver, limits), kit);
  screens.push(screen);
  return screen;
};

// A client whose daemon never comes up.
const offline = () => makeRelay(sha256).client;

// The rows the database keeps for the view, in their order.
const keptRows = (db: Database, call: Call) =>
  db
    .query("SELECT node FROM view_rows WHERE call = ? ORDER BY ord, key")
    .values(JSON.stringify({ action: call.action, input: call.input }))
    .map(([node]) => node);

const subscribe = (action: string, input: Record<string, unknown> = {}) => ({
  t: "Subscribe",
  p: { action, input },
});

it("shows the rows a view last showed on this device when it mounts with no connection on the next launch, as they stood after its last Put and Drop", async () => {
  const db = database();
  const daemon = fakeDaemon();
  const first = launch(db, daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("one", "two", "three"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"one"', '"two"', '"three"']));
  daemon.send(root.action, { _tag: "Put", row: { key: "row0", order: "5", node: "ONE" } });
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"two"', '"three"', '"ONE"']));
  daemon.send(root.action, { _tag: "Drop", key: "row1" });
  await vi.waitFor(() => expect(first.text()).toBe("threeONE"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"three"', '"ONE"']));
  first.unmount();
  const second = launch(db, offline());
  await vi.waitFor(() => expect(second.text()).toBe("threeONE"));
});

it("shows the rows it kept at once while connected, until the live stream's first item replaces them, and keeps the live rows in their place", async () => {
  const db = database();
  const before = fakeDaemon();
  const first = launch(db, before.client);
  await vi.waitFor(() => expect(before.open(root.action)).toHaveLength(1));
  before.send(root.action, snapshot("kept", "rows"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"kept"', '"rows"']));
  first.unmount();
  const daemon = fakeDaemon();
  const second = launch(db, daemon.client);
  await vi.waitFor(() => expect(second.text()).toBe("keptrows"));
  expect(daemon.open(root.action)).toHaveLength(1);
  daemon.send(root.action, { _tag: "Put", row: { key: "live", order: "0", node: "live" } });
  await vi.waitFor(() => expect(second.text()).toBe("live"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"live"']));
  second.unmount();
  const third = launch(db, offline());
  await vi.waitFor(() => expect(third.text()).toBe("live"));
});

// A driver whose reads of kept rows wait until the test opens the gate.
const heldReads = (driver: SqlDriver) => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const held: SqlDriver = {
    rows: async (sql, params) => {
      if (sql.startsWith("SELECT key, ord, node FROM view_rows")) await gate;
      return driver.rows(sql, params);
    },
    values: driver.values,
  };
  return { held, open };
};

it("leaves the live rows shown when the rows it kept are read after the live stream's first item", async () => {
  const db = database();
  const before = fakeDaemon();
  const first = launch(db, before.client);
  await vi.waitFor(() => expect(before.open(root.action)).toHaveLength(1));
  before.send(root.action, snapshot("kept"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"kept"']));
  first.unmount();
  const { held, open } = heldReads(sqliteDriver(db));
  const daemon = fakeDaemon();
  const second = launch(db, daemon.client, [root], held);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("live"));
  await vi.waitFor(() => expect(second.text()).toBe("live"));
  open();
  // The store writes the live rows once it has read the kept ones.
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"live"']));
  daemon.send(root.action, { _tag: "Put", row: { key: "more", order: "1", node: "more" } });
  await vi.waitFor(() => expect(second.text()).toBe("livemore"));
});

it("shows the rows it kept when the live stream ends before they are read", async () => {
  const db = database();
  const before = fakeDaemon();
  const first = launch(db, before.client);
  await vi.waitFor(() => expect(before.open(root.action)).toHaveLength(1));
  before.send(root.action, snapshot("kept"));
  await vi.waitFor(() => expect(keptRows(db, root)).toStrictEqual(['"kept"']));
  first.unmount();
  const { held, open } = heldReads(sqliteDriver(db));
  const daemon = fakeDaemon();
  const second = launch(db, daemon.client, [root], held);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.end(root.action, "the view stopped");
  await vi.waitFor(() => expect(second.text()).toBe("Cannot show acme/app/root: the view stopped"));
  open();
  await vi.waitFor(() => expect(second.text()).toBe("kept"));
});

it("keeps the live rows of a view, not the kept rows another subscription to the view shows after them, nor once that subscription ends", async () => {
  const db = database();
  const page = { action: "acme/app/page", input: {} };
  const before = fakeDaemon();
  const first = launch(db, before.client);
  await vi.waitFor(() => expect(before.open(root.action)).toHaveLength(1));
  before.send(root.action, snapshot(subscribe(page.action)));
  await vi.waitFor(() => expect(before.open(page.action)).toHaveLength(1));
  before.send(page.action, snapshot("old"));
  await vi.waitFor(() => expect(keptRows(db, page)).toStrictEqual(['"old"']));
  first.unmount();
  const daemon = fakeDaemon();
  const store = clientStore(sqliteDriver(db));
  let pages = 0;
  // The first subscription's live rows come while the second's kept rows are on their way.
  const racing: ClientStore = {
    ...store,
    view: (call) => {
      const view = store.view(call);
      if (call.action === page.action && ++pages === 2)
        daemon.open(page.action)[0]?.to.item(snapshot("new"));
      return view;
    },
  };
  const second = shown([root], daemon.client, racing);
  screens.push(second);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(subscribe(page.action), subscribe(page.action)));
  await vi.waitFor(() => expect(second.text()).toBe("newold"));
  // Each write of the root waits for every write queued before it.
  const written = async (nodes: ReadonlyArray<string>) => {
    for (const node of nodes) {
      daemon.send(root.action, { _tag: "Put", row: { key: node, order: "9", node } });
      await vi.waitFor(() => expect(keptRows(db, root)).toContain(JSON.stringify(node)));
    }
  };
  await written(["after", "later"]);
  expect(keptRows(db, page)).toStrictEqual(['"new"']);
  daemon.open(page.action)[1]?.to.end("the view stopped");
  await written(["ended", "since"]);
  expect(second.text()).toMatch(/^newold/u);
  expect(keptRows(db, page)).toStrictEqual(['"new"']);
});

it("shows nothing for a view this device never showed, and the kept rows of a view whose input names the same keys in another order", async () => {
  const db = database();
  const daemon = fakeDaemon();
  const first = launch(db, daemon.client, [
    { action: "acme/app/page", input: { a: 1, b: { c: 2, d: 3 } } },
  ]);
  await vi.waitFor(() => expect(daemon.open("acme/app/page")).toHaveLength(1));
  daemon.send("acme/app/page", snapshot("page ab"));
  await vi.waitFor(() => expect(first.text()).toBe("page ab"));
  await vi.waitFor(() =>
    expect(
      keptRows(db, { action: "acme/app/page", input: { a: 1, b: { c: 2, d: 3 } } }),
    ).toStrictEqual(['"page ab"']),
  );
  first.unmount();
  // The store reads what it kept for each view in the order they mount.
  const again = fakeDaemon();
  const second = launch(db, again.client);
  await vi.waitFor(() => expect(again.open(root.action)).toHaveLength(1));
  again.send(
    root.action,
    snapshot(subscribe("acme/app/other"), subscribe("acme/app/page", { b: { d: 3, c: 2 }, a: 1 })),
  );
  await vi.waitFor(() => expect(second.text()).toBe("page ab"));
});

const counter = `module.exports.Counter = function (props, host) {
  host.render({ t: "Text", c: [props.label] });
  return { update: () => {}, result: () => {}, dispatch: () => {}, resize: () => {}, dispose: () => {} };
};`;
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6YQAAAABJRU5ErkJggg==";

const nodes = async () => [
  {
    t: "Device",
    p: {
      module: { sha256: await sha256(counter), fetch: { action: "acme/app/device", input: {} } },
      export: "Counter",
      props: { label: "counter runs" },
    },
  },
  {
    t: "Image",
    p: {
      src: { sha256: await sha256(png), fetch: { action: "acme/app/image", input: {} } },
      alt: "kept image",
      width: 1,
      height: 1,
    },
  },
  "sibling",
];

const serving = () =>
  fakeDaemon({
    "acme/app/device": () => ({ _tag: "Success", output: counter }),
    "acme/app/image": () => ({ _tag: "Success", output: png }),
  });

const fetches = (calls: ReadonlyArray<Call>, action: string) =>
  calls.filter((call) => call.action === action).length;

// Shows the Device and the Image once while connected, and leaves the window closed.
const shownOnce = async (db: Database) => {
  const daemon = serving();
  const first = launch(db, daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(...(await nodes())));
  await vi.waitFor(() => {
    expect(first.text()).toBe("counter runssibling");
    expect(first.container.querySelector("img")?.getAttribute("src")).toBe(png);
  });
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 2 }),
  );
  first.unmount();
};

it("runs a Device's code and shows an Image it fetched before, with no connection on the next launch", async () => {
  const db = database();
  await shownOnce(db);
  const second = launch(db, offline());
  await vi.waitFor(() => {
    expect(second.text()).toBe("counter runssibling");
    expect(second.container.querySelector("img")?.getAttribute("src")).toBe(png);
  });
});

it("shows a placeholder in place of a Device whose kept code no longer has its SHA-256, runs none of it, and fetches the code again on the next launch", async () => {
  const db = database();
  await shownOnce(db);
  db.run(`UPDATE texts SET text = replace(text, 'props.label', '"tampered"')`);
  const second = launch(db, offline());
  await vi.waitFor(() => expect(second.text()).toContain("sibling"));
  await vi.waitFor(() =>
    expect(second.text()).toMatch(
      /^Cannot show Counter: its code as this device kept it has SHA-256 [0-9a-f]{64}, not the [0-9a-f]{64} its node names, so it was not runsibling$/u,
    ),
  );
  second.unmount();
  const daemon = serving();
  const third = launch(db, daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(...(await nodes())));
  await vi.waitFor(() => expect(third.text()).toBe("counter runssibling"));
  expect(fetches(daemon.calls, "acme/app/device")).toBe(1);
  expect(fetches(daemon.calls, "acme/app/image")).toBe(0);
});

// Device code that draws an Image it is given, as a plugin's own component fetches its pictures.
const picture = `module.exports.Picture = function (props, host) {
  host.render({ t: "Image", p: { src: props.src, alt: "drawn", width: 1, height: 1 } });
  return { update: () => {}, result: () => {}, dispatch: () => {}, resize: () => {}, dispose: () => {} };
};`;
const drawn = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=";

const drawing = async () => ({
  t: "Device",
  p: {
    module: { sha256: await sha256(picture), fetch: { action: "acme/app/picture", input: {} } },
    export: "Picture",
    props: { src: { sha256: await sha256(drawn), fetch: { action: "acme/app/drawn", input: {} } } },
  },
});

const drawingDaemon = () =>
  fakeDaemon({
    "acme/app/device": () => ({ _tag: "Success", output: counter }),
    "acme/app/image": () => ({ _tag: "Success", output: png }),
    "acme/app/picture": () => ({ _tag: "Success", output: picture }),
    "acme/app/drawn": () => ({ _tag: "Success", output: drawn }),
  });

const images = (screen: { readonly container: HTMLElement }) =>
  [...screen.container.querySelectorAll("img")].map((image) => image.getAttribute("src"));

it("shows an Image that a Device's code drew, fetched before, with no connection on the next launch", async () => {
  const db = database();
  const daemon = drawingDaemon();
  const first = launch(db, daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(await drawing(), "sibling"));
  await vi.waitFor(() => expect(images(first)).toStrictEqual([drawn]));
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 2 }),
  );
  first.unmount();
  const second = launch(db, offline());
  await vi.waitFor(() => {
    expect(second.text()).toBe("sibling");
    expect(images(second)).toStrictEqual([drawn]);
  });
});

it("drops the texts a view's rows named once its rows change to name none of them", async () => {
  const db = database();
  await shownOnce(db);
  const daemon = serving();
  const screen = launch(db, daemon.client);
  await vi.waitFor(() => expect(screen.text()).toBe("counter runssibling"));
  daemon.send(root.action, snapshot("plain"));
  await vi.waitFor(() => expect(screen.text()).toBe("plain"));
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 0 }),
  );
});

it("keeps the code and image texts again when rows that name them come back after the texts were dropped in the same window", async () => {
  const db = database();
  await shownOnce(db);
  const daemon = serving();
  const screen = launch(db, daemon.client);
  await vi.waitFor(() => expect(screen.text()).toBe("counter runssibling"));
  daemon.send(root.action, snapshot("plain"));
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 0 }),
  );
  daemon.send(root.action, snapshot(...(await nodes())));
  await vi.waitFor(() => expect(keptRows(db, root)).toHaveLength(3));
  screen.unmount();
  const offlineScreen = launch(db, offline());
  await vi.waitFor(() => {
    expect(offlineScreen.text()).toBe("counter runssibling");
    expect(images(offlineScreen)).toStrictEqual([png]);
  });
});

const page = (n: number) => ({ action: "acme/app/page", input: { n } });
// A page's one row: 150 characters of two bytes each, then its number.
const pageText = (n: number) => `${"é".repeat(150)}${n}`;

// Shows each page in turn in the root, as a tab bar switches the view it subscribes to.
const shownInTurn = async (
  db: Database,
  pages: ReadonlyArray<number>,
  limits: Parameters<typeof clientStore>[1],
  driver: SqlDriver = sqliteDriver(db),
) => {
  const daemon = fakeDaemon();
  const screen = launch(db, daemon.client, [root], driver, limits);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  await showInTurn(db, daemon, screen, pages);
  return { screen, daemon };
};

const showInTurn = async (
  db: Database,
  daemon: ReturnType<typeof fakeDaemon>,
  screen: ReturnType<typeof launch>,
  pages: ReadonlyArray<number>,
) => {
  for (const n of pages) {
    daemon.send(root.action, snapshot(subscribe("acme/app/page", { n })));
    await vi.waitFor(() =>
      expect(daemon.open("acme/app/page").map((each) => each.call.input)).toStrictEqual([{ n }]),
    );
    daemon.send("acme/app/page", snapshot(pageText(n)));
    await vi.waitFor(() => expect(screen.text()).toBe(pageText(n)));
    await vi.waitFor(() =>
      expect(keptRows(db, page(n))).toStrictEqual([JSON.stringify(pageText(n))]),
    );
  }
};

// What the kept rows store, in UTF-8 bytes: each row's call, key, order and node.
const keptBytes = (db: Database) =>
  db
    .query(
      `SELECT SUM(length(CAST(call AS BLOB)) + length(CAST(key AS BLOB)) + length(CAST(ord AS BLOB))
        + length(CAST(node AS BLOB))) AS bytes FROM view_rows`,
    )
    .get();

const keptPages = (db: Database, pages: ReadonlyArray<number>) =>
  pages.filter((n) => keptRows(db, page(n)).length > 0);

it("drops whole views, least recently shown first, until the rows it keeps take at most the cap, and keeps the views it shows", async () => {
  const db = database();
  // The root's row stores 37 bytes of call, 4 of key, 1 of order and 64 of node; each page's row
  // 42, 4, 1 and 303. So the cap holds the root and three pages.
  const { screen } = await shownInTurn(db, [1, 2, 3, 4, 5, 6, 7], { viewBytes: 1200 });
  await vi.waitFor(() => expect(keptPages(db, [1, 2, 3, 4, 5, 6, 7])).toStrictEqual([5, 6, 7]));
  expect(keptBytes(db)).toStrictEqual({ bytes: 106 + 3 * 350 });
  screen.unmount();
  const daemon = fakeDaemon();
  const again = launch(db, daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(...[4, 5, 7].map((n) => subscribe("acme/app/page", { n }))));
  await vi.waitFor(() => expect(again.text()).toBe(pageText(5) + pageText(7)));
});

it("counts showing a view again, with no new rows, as its most recent show", async () => {
  const db = database();
  const { screen } = await shownInTurn(db, [1, 2, 3, 1, 4], { viewBytes: 1200 });
  await vi.waitFor(() => expect(keptPages(db, [1, 2, 3, 4])).toStrictEqual([1, 3, 4]));
  screen.unmount();
});

it("counts the rows a view keeps as they stand after each write, not every row it ever kept", async () => {
  const db = database();
  const daemon = fakeDaemon();
  const screen = launch(db, daemon.client, [root], sqliteDriver(db), { viewBytes: 1200 });
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(subscribe("acme/app/page", { n: 1 })));
  await vi.waitFor(() => expect(daemon.open("acme/app/page")).toHaveLength(1));
  for (let n = 1; n <= 10; n++) {
    daemon.send("acme/app/page", snapshot(pageText(n)));
    await vi.waitFor(() =>
      expect(keptRows(db, page(1))).toStrictEqual([JSON.stringify(pageText(n))]),
    );
  }
  screen.unmount();
  const { screen: again } = await shownInTurn(db, [2, 3], { viewBytes: 1200 });
  await vi.waitFor(() => expect(keptRows(db, page(3))).toHaveLength(1));
  expect(keptPages(db, [1, 2, 3])).toStrictEqual([1, 2, 3]);
  again.unmount();
});

it("counts the call, key and order each kept row stores toward the cap, not its node alone", async () => {
  const db = database();
  const daemon = fakeDaemon();
  const screen = launch(db, daemon.client, [root], sqliteDriver(db), { viewBytes: 1000 });
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  for (const n of [1, 2, 3]) {
    daemon.send(root.action, snapshot(subscribe("acme/app/page", { n })));
    await vi.waitFor(() =>
      expect(daemon.open("acme/app/page").map((each) => each.call.input)).toStrictEqual([{ n }]),
    );
    daemon.send("acme/app/page", {
      _tag: "Snapshot",
      rows: [{ key: "k".repeat(2000), order: "o".repeat(2000), node: String(n) }],
    });
    await vi.waitFor(() => expect(screen.text()).toBe(String(n)));
    await vi.waitFor(() =>
      expect(keptRows(db, page(n))).toStrictEqual([JSON.stringify(String(n))]),
    );
  }
  await vi.waitFor(() => expect(keptPages(db, [1, 2, 3])).toStrictEqual([3]));
});

it("keeps the rows of a view it shows that alone takes more than the cap", async () => {
  const db = database();
  const { screen } = await shownInTurn(db, [1, 2], { viewBytes: 100 });
  await vi.waitFor(() => expect(keptPages(db, [1, 2])).toStrictEqual([2]));
  screen.unmount();
});

it("drops the texts that only the rows of dropped views named, and the images their Devices drew", async () => {
  const db = database();
  const daemon = drawingDaemon();
  const screen = launch(db, daemon.client, [root], sqliteDriver(db), { viewBytes: 1000 });
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(subscribe("acme/app/page", { n: 0 })));
  await vi.waitFor(() => expect(daemon.open("acme/app/page")).toHaveLength(1));
  daemon.send("acme/app/page", snapshot(...(await nodes()), await drawing()));
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 4 }),
  );
  await showInTurn(db, daemon, screen, [1, 2]);
  await vi.waitFor(() => expect(keptPages(db, [0, 1, 2])).toStrictEqual([1, 2]));
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 0 }),
  );
});

// Shows the named views at once in the root.
const shownTogether = async (db: Database, names: ReadonlyArray<string>, viewBytes: number) => {
  const daemon = fakeDaemon();
  const screen = launch(db, daemon.client, [root], sqliteDriver(db), { viewBytes });
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(...names.map((name) => subscribe(`acme/${name}/page`))));
  for (const name of names)
    await vi.waitFor(() => expect(daemon.open(`acme/${name}/page`)).toHaveLength(1));
  return { daemon, screen };
};

const named = (name: string) => ({ action: `acme/${name}/page`, input: {} });
// A named view's one row: 150 characters of two bytes each, then its name.
const namedText = (name: string) => `${"é".repeat(150)}${name}`;
const sendNamed = async (db: Database, daemon: ReturnType<typeof fakeDaemon>, name: string) => {
  daemon.send(`acme/${name}/page`, snapshot(namedText(name)));
  await vi.waitFor(() =>
    expect(keptRows(db, named(name))).toStrictEqual([JSON.stringify(namedText(name))]),
  );
};
const keptNamed = (db: Database, names: ReadonlyArray<string>) =>
  names.filter((name) => keptRows(db, named(name)).length > 0);

it("drops the least recently shown views once the views that held the rows it keeps over the cap are no longer shown", async () => {
  const db = database();
  const { daemon, screen } = await shownTogether(db, ["one", "two", "three"], 400);
  for (const name of ["one", "two", "three"]) await sendNamed(db, daemon, name);
  expect(keptNamed(db, ["one", "two", "three"])).toStrictEqual(["one", "two", "three"]);
  screen.unmount();
  await vi.waitFor(() => expect(keptNamed(db, ["one", "two", "three"])).toStrictEqual(["three"]));
  // three's row: its call, 39 bytes, key row0, order 0, and two quotes around 300 bytes and "three".
  expect(keptBytes(db)).toStrictEqual({ bytes: 39 + 4 + 1 + 2 + 300 + 5 });
});

it("counts a view as shown when it mounts, not when its first rows come", async () => {
  const db = database();
  const { daemon, screen } = await shownTogether(db, ["one", "two"], 400);
  await sendNamed(db, daemon, "two");
  await sendNamed(db, daemon, "one");
  screen.unmount();
  await vi.waitFor(() => expect(keptNamed(db, ["one", "two"])).toStrictEqual(["two"]));
});

it("keeps the rows of a view that mounts while an eviction drops it, and drops the next least recently shown view in its place", async () => {
  const db = database();
  const base = sqliteDriver(db);
  let armed = false;
  let reached = () => {};
  const atDelete = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const driver: SqlDriver = {
    rows: async (sql, params) => {
      if (
        armed &&
        sql.startsWith("DELETE FROM view_rows") &&
        params[0] === JSON.stringify(page(1))
      ) {
        armed = false;
        reached();
        await gate;
      }
      return base.rows(sql, params);
    },
    values: base.values,
  };
  const { screen, daemon } = await shownInTurn(db, [1, 2, 3], { viewBytes: 1200 }, driver);
  armed = true;
  daemon.send(root.action, snapshot(subscribe("acme/app/page", { n: 4 })));
  await vi.waitFor(() =>
    expect(daemon.open("acme/app/page").map((each) => each.call.input)).toStrictEqual([{ n: 4 }]),
  );
  daemon.send("acme/app/page", snapshot(pageText(4)));
  await atDelete;
  daemon.send(root.action, snapshot(subscribe("acme/app/page", { n: 1 })));
  await vi.waitFor(() =>
    expect(daemon.open("acme/app/page").map((each) => each.call.input)).toStrictEqual([{ n: 1 }]),
  );
  release();
  await vi.waitFor(() => expect(screen.text()).toBe(pageText(1)));
  await vi.waitFor(() => expect(keptPages(db, [1, 2, 3, 4])).toStrictEqual([1, 3, 4]));
});

// Device code whose source drags a ghost that alone draws the Image it is given.
const ghosting = `module.exports.Ghosting = function (props, host) {
  const ghost = { t: "Image", p: { src: props.src, alt: "ghost", width: 1, height: 1 } };
  host.render({
    t: "View",
    p: { onDrag: { event: "drag" } },
    c: [{ t: "Pressable", p: { onPress: { event: "press" }, label: "source", drag: { id: "source", kind: "tab", ghost } }, c: ["source"] }],
  });
  return { update: () => {}, result: () => {}, dispatch: () => {}, resize: () => {}, dispose: () => {} };
};`;

it("shows the Image a Device's drag ghost drew, fetched before, with no connection on the next launch", async () => {
  const db = database();
  const device = {
    t: "Device",
    p: {
      module: { sha256: await sha256(ghosting), fetch: { action: "acme/app/ghosting", input: {} } },
      export: "Ghosting",
      props: {
        src: { sha256: await sha256(drawn), fetch: { action: "acme/app/drawn", input: {} } },
      },
    },
  };
  const daemon = fakeDaemon({
    "acme/app/ghosting": () => ({ _tag: "Success", output: ghosting }),
    "acme/app/drawn": () => ({ _tag: "Success", output: drawn }),
  });
  const ghostImage = () => document.querySelector("img[alt='ghost']")?.getAttribute("src");
  const dragged = async (screen: { readonly container: HTMLElement }) => {
    await hold(await button(screen.container, "source"), [20, 0]);
    await vi.waitFor(() => expect(ghostImage()).toBe(drawn));
    await release(20, 0);
  };
  const first = launch(db, daemon.client, [root], sqliteDriver(db), undefined, drag);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(device));
  await dragged(first);
  await vi.waitFor(() =>
    expect(db.query("SELECT COUNT(*) AS count FROM texts").get()).toStrictEqual({ count: 2 }),
  );
  first.unmount();
  await dragged(launch(db, offline(), [root], sqliteDriver(db), undefined, drag));
});
