import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { openPage, respond } from "@usepico/ui-desktop/routes";
import { builtPage } from "../../test/page.ts";

type Home = Parameters<typeof respond>[1];

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const tempHome = () => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-routes-"));
  roots.push(dir);
  return dir;
};

const at = (dir: string): Home => ({ _tag: "Home", dir, isDefault: false });

const answer = async (home: Home, path: string) => {
  const response = await respond(new Request(`app://pico${path}`), home);
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.text(),
  };
};

const types = {
  "index.html": "text/html; charset=utf-8",
  "page.js": "text/javascript; charset=utf-8",
  "wa-sqlite.wasm": "application/wasm",
};

// A page as a start leaves it, with a file that its page.json does not list.
const writePage = (home: string, id: string) => {
  const dir = join(home, "page", id);
  mkdirSync(join(dir, "desktop"), { recursive: true });
  for (const name of [...Object.keys(types), "notes.txt"])
    writeFileSync(join(dir, "desktop", name), `${name} of ${id}`);
  const desktop = Object.entries(types).map(([path, type]) => ({
    path,
    type,
    sha256: "",
    size: 1,
  }));
  writeFileSync(
    join(dir, "page.json"),
    JSON.stringify({
      id,
      version: "v1",
      shells: { desktop, phone: [] },
      code: { desktop: [], phone: [] },
    }),
  );
};

const plugins = [
  { package: "@me/clock", name: null, status: { _tag: "Off", reason: "x", problem: true } },
];

const writeCurrent = (home: string, page: string) =>
  writeFileSync(
    join(home, "page/current.json"),
    JSON.stringify({ page, plugins, previous: null, pid: 1 }),
  );

const [a, b] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"] as const;
const html = types["index.html"];
const none = { status: 404, type: null, body: "" };

describe("respond", () => {
  it("serves the page current.json names at the window's URL, and each page's files under its id with the type each needs, and no file its page.json does not list", async () => {
    const dir = tempHome();
    const home = at(dir);
    writePage(dir, a);
    writePage(dir, b);
    writeCurrent(dir, a);
    expect(await answer(home, "/index.html?launch=x")).toStrictEqual({
      status: 200,
      type: html,
      body: `index.html of ${a}`,
    });
    writeCurrent(dir, b);
    expect(await answer(home, "/")).toMatchObject({ body: `index.html of ${b}` });
    const files = [a, b].flatMap((id) =>
      Object.entries(types).map((file) => [id, ...file] as const),
    );
    for (const [id, name, type] of files)
      expect(await answer(home, `/${id}/${name}`)).toStrictEqual({
        status: 200,
        type,
        body: `${name} of ${id}`,
      });
    const refused = [
      `/${a}/notes.txt`,
      `/${a}/page.json`,
      `/${a}/desktop/page.js`,
      `/${a}/`,
      `/${a}`,
      `/${a}/..%2f${b}%2fdesktop%2fpage.js`,
      `/${a}/../page.js`,
      `/${a}/%2e%2e/${b}/desktop/page.js`,
      "/cccccccccccc/page.js",
      "/..%2f..%2fpage.js",
      "/page.js",
      "/current",
    ];
    expect(await Promise.all(refused.map((path) => answer(home, path)))).toStrictEqual(
      refused.map(() => none),
    );
  });

  it("serves a file only when its page.json lists it as the page's own, and never the window code it lists apart, which names the code that runs by what its three files hold", async () => {
    const dir = tempHome();
    const home = at(dir);
    const id = "0123456789ab";
    const own = ["index.html", "notes.txt"];
    const code = ["main.js", "preload.cjs", "layer-preload.cjs", "package.json"];
    const desktop = join(dir, "page", id, "desktop");
    mkdirSync(desktop, { recursive: true });
    for (const name of [...own, ...code]) writeFileSync(join(desktop, name), name);
    const listed = (paths: string[]) =>
      paths.map((path) => ({ path, type: "text/plain", sha256: "", size: 1 }));
    writeFileSync(
      join(dir, "page", id, "page.json"),
      JSON.stringify({
        id,
        version: "v1",
        shells: { desktop: listed(own), phone: [] },
        code: { desktop: listed(code), phone: [] },
      }),
    );
    writeCurrent(dir, id);
    expect(await answer(home, `/${id}/notes.txt`)).toMatchObject({
      status: 200,
      body: "notes.txt",
    });
    for (const name of code) expect(await answer(home, `/${id}/${name}`)).toStrictEqual(none);
    const codeOf = async (of: Home) => {
      const open = await openPage(of);
      return open._tag === "Page" ? open.code : undefined;
    };
    const named = await codeOf(home);
    expect(named).toMatch(/^[0-9a-f]{64}:[0-9a-f]{64}:[0-9a-f]{64}$/u);
    writeFileSync(join(desktop, "main.js"), "other");
    expect(await codeOf(home)).not.toBe(named);
    writeFileSync(join(desktop, "main.js"), "main.js");
    expect(await codeOf(home)).toBe(named);
    writeFileSync(join(desktop, "layer-preload.cjs"), "other");
    expect(await codeOf(home)).not.toBe(named);
    writeFileSync(join(desktop, "layer-preload.cjs"), "layer-preload.cjs");
    rmSync(join(desktop, "preload.cjs"));
    expect(await codeOf(home)).toBeUndefined();
  });

  it("refuses the window code of a page that pico really built, and serves its index.html and page.js", async () => {
    const dir = tempHome();
    mkdirSync(join(dir, "page"));
    const home = at(dir);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const built = yield* builtPage({ hooked: false, plugins: {} });
          symlinkSync(built.dir, join(dir, "page", built.id));
          yield* Effect.promise(async () => {
            for (const name of ["main.js", "preload.cjs", "layer-preload.cjs", "package.json"]) {
              expect(readFileSync(join(built.dir, "desktop", name)).length).toBeGreaterThan(0);
              expect(await answer(home, `/${built.id}/${name}`)).toStrictEqual(none);
            }
            for (const name of ["index.html", "page.js"])
              expect(await answer(home, `/${built.id}/${name}`)).toMatchObject({ status: 200 });
          });
        }),
      ),
    );
  }, 60_000);

  it("answers current.json with the page and the plugins of the last ready start, and while there is no page to open serves one that waits, and says why and what to run", async () => {
    const parent = tempHome();
    const dir = join(parent, "my home");
    const home = at(dir);
    const file = join(dir, "page/current.json");
    const current = async (of: Home) => {
      const { status, body } = await answer(of, "/current.json");
      return [status, JSON.parse(body) as unknown];
    };
    const restart = `usepico --home '${dir}' restart`;
    const never = [
      404,
      { why: `pico has not started for ${dir}.`, command: `usepico --home '${dir}' start` },
    ];
    expect(await current(home)).toStrictEqual(never);
    mkdirSync(join(dir, "page"), { recursive: true });
    expect(await current(home)).toStrictEqual(never);
    const waiting = await answer(home, "/index.html");
    expect(waiting).toMatchObject({ status: 200, type: html });
    expect(waiting.body).toContain("Run <code");

    writeCurrent(dir, a);
    expect(await current(home)).toStrictEqual([
      404,
      {
        why: `pico's page cannot be read from ${dir}/page/${a}/page.json: ENOENT.`,
        command: restart,
      },
    ]);
    expect((await answer(home, "/")).body).toBe(waiting.body);
    writePage(dir, a);
    const index = join(dir, "page", a, "desktop/index.html");
    for (const [code, broken] of [
      ["EACCES", () => chmodSync(index, 0)],
      ["ENOENT", () => rmSync(index)],
    ] as const) {
      broken();
      expect(await current(home)).toStrictEqual([
        404,
        { why: `pico's page cannot be read from ${index}: ${code}.`, command: restart },
      ]);
      expect((await answer(home, "/")).body).toBe(waiting.body);
    }
    writePage(dir, a);
    expect(await current(home)).toStrictEqual([200, { page: a, plugins }]);
    chmodSync(file, 0);
    expect(await current(home)).toStrictEqual([
      404,
      { why: `pico's page cannot be read from ${file}: EACCES.`, command: restart },
    ]);
    chmodSync(file, 0o600);
    writeCurrent(dir, "../elsewhere");
    expect(await current(home)).toStrictEqual([
      404,
      { why: `pico's page cannot be read from ${file}: the file is damaged.`, command: restart },
    ]);
    writeFileSync(file, '{"page":"');
    expect(await current(home)).toStrictEqual([
      404,
      { why: `pico's page cannot be read from ${file}: the file is damaged.`, command: restart },
    ]);

    const users = join(homedir(), "no-such-pico-home");
    expect(await current({ _tag: "Home", dir: users, isDefault: true })).toStrictEqual([
      404,
      { why: "pico has not started for ~/no-such-pico-home.", command: "usepico start" },
    ]);
    expect(await current(at(users))).toMatchObject([
      404,
      { command: "usepico --home ~/no-such-pico-home start" },
    ]);
    expect(await current({ _tag: "NoHome", problem: "no home" })).toStrictEqual([
      404,
      { why: "no home.", command: null },
    ]);
  });

  it("serves server.json as it is on disk at each request: its bytes, 404 while it does not exist or no home is known, and 500 with the error code when it cannot be read", async () => {
    const dir = tempHome();
    const file = join(dir, "data/@usepico/server/server.json");
    mkdirSync(join(dir, "data/@usepico/server"), { recursive: true });
    const get = (home: Home) => answer(home, "/server.json");
    const missing = await get(at(dir));
    writeFileSync(file, "first");
    const first = await get(at(dir));
    writeFileSync(file, "second");
    const second = await get(at(dir));
    chmodSync(file, 0);
    const unreadable = await get(at(dir));
    const noHome = await get({ _tag: "NoHome", problem: "no home" });
    expect([missing, first, second, unreadable, noHome]).toStrictEqual([
      none,
      { status: 200, type: "application/json", body: "first" },
      { status: 200, type: "application/json", body: "second" },
      { status: 500, type: "text/plain; charset=utf-8", body: "EACCES" },
      none,
    ]);
  });
});
