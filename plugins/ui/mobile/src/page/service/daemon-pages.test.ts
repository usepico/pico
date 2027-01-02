import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { daemonPlugin } from "@usepico/daemon/plugin";
import { loopback } from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const id = "aaaaaaaaaaaa";
const windowCode = { "main.js": "main", "preload.cjs": "preload", "package.json": "{}" };
const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

// A pico home with the page id, whose phone has index.html and a file of its own, and whose desktop has index.html, a font and the
// window's code beside them, and a file outside the page that no path may reach, and the daemon of a start
// that runs with page, which a client calls.
const picoWith = (page: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { home, serverDir } = yield* picoHome;
    yield* fs.makeDirectory(`${home}/page/${id}/phone`, { recursive: true });
    yield* fs.writeFileString(`${home}/page/${id}/phone/index.html`, "<p>phone</p>");
    yield* fs.writeFileString(`${home}/page/${id}/phone/phone.txt`, "phone bytes");
    yield* fs.writeFileString(`${home}/page/secret.txt`, "private");
    yield* fs.makeDirectory(`${home}/page/${id}/desktop`, { recursive: true });
    const listed = (path: string, text: string) => ({
      path,
      sha256: sha256(text),
      size: text.length,
      type: "text/plain",
    });
    const desktopFiles = { "index.html": "<p>desktop</p>", "font.woff2": "font", ...windowCode };
    for (const [path, text] of Object.entries(desktopFiles))
      yield* fs.writeFileString(`${home}/page/${id}/desktop/${path}`, text);
    yield* fs.writeFileString(
      `${home}/page/${id}/page.json`,
      json({
        id,
        version: "v1",
        shells: {
          desktop: [listed("index.html", "<p>desktop</p>"), listed("font.woff2", "font")],
          phone: [listed("index.html", "<p>phone</p>"), listed("phone.txt", "phone bytes")],
        },
        code: {
          desktop: Object.entries(windowCode).map(([path, text]) => listed(path, text)),
          phone: [],
        },
      }),
    );
    const server = yield* startServer(home, serverDir, [
      {
        name: "@usepico/daemon",
        definition: daemonPlugin(
          home,
          Effect.void,
          Effect.succeed({ page, plugins: [], restricted: null }),
          Effect.never,
          Effect.void,
        ),
      },
    ]);
    const { client } = yield* loopback(server).open;
    return (action: string, input: Record<string, string> = {}) => client.call(action, input);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

describe("the page pico/daemon gives a client", () => {
  it.effect(
    "lists the files of the page this start runs with, and gives each one's bytes in base64",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        const page = yield* call("pico/daemon/page");
        expect(page).toMatchObject({
          _tag: "Success",
          output: { id, files: [{ path: "index.html" }, { path: "phone.txt" }] },
        });
        expect(yield* call("pico/daemon/page-file", { id, path: "index.html" })).toStrictEqual({
          _tag: "Success",
          output: { _tag: "File", base64: Buffer.from("<p>phone</p>").toString("base64") },
        });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "refuses a path outside the page, a page it does not have and a file it does not list, by type",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        const refused = (reason: string) => ({
          _tag: "Success",
          output: { _tag: "Refused", reason },
        });
        const ask = (pageId: string, path: string) =>
          call("pico/daemon/page-file", { id: pageId, path });
        expect(yield* ask(id, "../../secret.txt")).toStrictEqual(refused("no such file"));
        expect(yield* ask(id, "/etc/hosts")).toStrictEqual(refused("no such file"));
        expect(yield* ask("bbbbbbbbbbbb", "index.html")).toStrictEqual(refused("no such page"));
        expect(yield* ask("../page", "index.html")).toStrictEqual(refused("no such page"));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "fails to list a page that its start runs with and the home no longer has",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith("cccccccccccc");
        const answer = yield* call("pico/daemon/page");
        expect(answer).toMatchObject({ _tag: "Failure" });
        expect(json(answer)).toContain("cccccccccccc");
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives the desktop the page's own files and none of the window's code, and the phone its files when no shell is named",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        const desktop = yield* call("pico/daemon/page", { shell: "desktop" });
        expect(desktop).toMatchObject({
          _tag: "Success",
          output: { id, files: [{ path: "index.html" }, { path: "font.woff2" }] },
        });
        expect(json(desktop)).not.toMatch(/main\.js|preload\.cjs|package\.json/u);
        expect(yield* call("pico/daemon/page", { shell: "phone" })).toStrictEqual(
          yield* call("pico/daemon/page"),
        );
        const given = (path: string, shell?: string) =>
          call("pico/daemon/page-file", { id, path, ...(shell === undefined ? {} : { shell }) });
        expect(yield* given("font.woff2", "desktop")).toStrictEqual({
          _tag: "Success",
          output: { _tag: "File", base64: Buffer.from("font").toString("base64") },
        });
        expect(yield* given("index.html", "desktop")).toStrictEqual({
          _tag: "Success",
          output: { _tag: "File", base64: Buffer.from("<p>desktop</p>").toString("base64") },
        });
        expect(yield* given("index.html")).toStrictEqual(yield* given("index.html", "phone"));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "refuses the window's code as no such file in either shell, and a phone file asked for as a desktop file",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        const noFile = { _tag: "Success", output: { _tag: "Refused", reason: "no such file" } };
        for (const shell of ["desktop", "phone"])
          for (const path of [...Object.keys(windowCode), "../page.json", "/etc/hosts"])
            expect(yield* call("pico/daemon/page-file", { id, path, shell })).toStrictEqual(noFile);
        expect(yield* call("pico/daemon/page-file", { id, path: "main.js" })).toStrictEqual(noFile);
        for (const { path, shell } of [
          { path: "font.woff2", shell: "phone" },
          { path: "phone.txt", shell: "desktop" },
        ])
          expect(yield* call("pico/daemon/page-file", { id, path, shell })).toStrictEqual(noFile);
        expect(yield* call("pico/daemon/page-file", { id, path: "phone.txt" })).toStrictEqual({
          _tag: "Success",
          output: { _tag: "File", base64: Buffer.from("phone bytes").toString("base64") },
        });
        expect(
          yield* call("pico/daemon/page-file", {
            id: "bbbbbbbbbbbb",
            path: "main.js",
            shell: "desktop",
          }),
        ).toStrictEqual({ _tag: "Success", output: { _tag: "Refused", reason: "no such page" } });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "fails as invalid input for a shell that does not exist",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        for (const action of ["pico/daemon/page", "pico/daemon/page-file"]) {
          const input = action === "pico/daemon/page" ? {} : { id, path: "index.html" };
          expect(yield* call(action, { ...input, shell: "phone" })).toMatchObject({
            _tag: "Success",
          });
          const answer = yield* call(action, { ...input, shell: "tablet" });
          expect(answer).toMatchObject({ _tag: "Failure", code: "invalid" });
        }
      }).pipe(Effect.scoped),
    30_000,
  );
});
