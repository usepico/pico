import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { respond } from "@usepico/ui-desktop/routes";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const dirs = () => {
  const root = mkdtempSync(join(tmpdir(), "desktop-routes-"));
  roots.push(root);
  const pageDir = join(root, "page");
  const serverDir = join(root, "home/data/@usepico/server");
  mkdirSync(join(pageDir, "effect/ui"), { recursive: true });
  mkdirSync(serverDir, { recursive: true });
  for (const file of [
    "index.html",
    "page.js",
    "worker.js",
    "wa-sqlite.wasm",
    "main.js",
    "effect/ui/Feature.js",
    "effect/notes.txt",
  ])
    writeFileSync(join(pageDir, file), `the ${file} bytes`);
  return { pageDir, serverDir };
};

const answer = async (response: Promise<Response>) => {
  const { status, headers } = await response;
  return { status, type: headers.get("content-type"), body: await (await response).text() };
};

describe("respond", () => {
  it("serves the window's files with the type each needs, and nothing else from the page directory", async () => {
    const { pageDir, serverDir } = dirs();
    const get = (path: string) =>
      answer(
        respond(new Request(`app://pico${path}`), {
          pageDir,
          launch: { _tag: "Home", serverDir },
        }),
      );
    expect(
      await Promise.all(
        [
          "/",
          "/page.js",
          "/worker.js",
          "/wa-sqlite.wasm",
          "/effect/ui/Feature.js",
          "/effect/notes.txt",
          "/effect/..%2fmain.js",
          "/main.js",
          "/../page/main.js",
        ].map(get),
      ),
    ).toStrictEqual([
      { status: 200, type: "text/html; charset=utf-8", body: "the index.html bytes" },
      { status: 200, type: "text/javascript; charset=utf-8", body: "the page.js bytes" },
      { status: 200, type: "text/javascript; charset=utf-8", body: "the worker.js bytes" },
      { status: 200, type: "application/wasm", body: "the wa-sqlite.wasm bytes" },
      {
        status: 200,
        type: "text/javascript; charset=utf-8",
        body: "the effect/ui/Feature.js bytes",
      },
      { status: 404, type: null, body: "" },
      { status: 404, type: null, body: "" },
      { status: 404, type: null, body: "" },
      { status: 404, type: null, body: "" },
    ]);
  });

  it("serves server.json as it is on disk at each request: its bytes, 404 while it does not exist or no home is known, and 500 with the error code when it cannot be read", async () => {
    const { pageDir, serverDir } = dirs();
    const file = join(serverDir, "server.json");
    const get = (launch: Parameters<typeof respond>[1]["launch"]) =>
      answer(respond(new Request("app://pico/server.json"), { pageDir, launch }));
    const home = { _tag: "Home", serverDir } as const;
    const missing = await get(home);
    writeFileSync(file, "first");
    const first = await get(home);
    writeFileSync(file, "second");
    const second = await get(home);
    chmodSync(file, 0);
    const unreadable = await get(home);
    const noHome = await get({ _tag: "NoHome", problem: "no home" });
    expect([missing, first, second, unreadable, noHome]).toStrictEqual([
      { status: 404, type: null, body: "" },
      { status: 200, type: "application/json", body: "first" },
      { status: 200, type: "application/json", body: "second" },
      { status: 500, type: "text/plain; charset=utf-8", body: "EACCES" },
      { status: 404, type: null, body: "" },
    ]);
  });
});
