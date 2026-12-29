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
const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

// A pico home with the page id, whose phone has index.html, and a file outside the page that no path may reach, and
// the daemon of a start that runs with page, which a client calls.
const picoWith = (page: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { home, serverDir } = yield* picoHome;
    yield* fs.makeDirectory(`${home}/page/${id}/phone`, { recursive: true });
    yield* fs.writeFileString(`${home}/page/${id}/phone/index.html`, "<p>phone</p>");
    yield* fs.writeFileString(`${home}/page/secret.txt`, "private");
    const file = {
      path: "index.html",
      sha256: sha256("<p>phone</p>"),
      size: 12,
      type: "text/html",
    };
    yield* fs.writeFileString(
      `${home}/page/${id}/page.json`,
      json({ id, version: "v1", shells: { desktop: [], phone: [file] } }),
    );
    const server = yield* startServer(home, serverDir, [
      {
        name: "@usepico/daemon",
        definition: daemonPlugin(
          home,
          Effect.void,
          Effect.succeed({ page, plugins: [] }),
          Effect.never,
          Effect.void,
        ),
      },
    ]);
    const { client } = yield* loopback(server).open;
    return (action: string, input: Record<string, string> = {}) => client.call(action, input);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

describe("the page pico/daemon gives the phone", () => {
  it.effect(
    "lists the files of the page this start runs with, and gives each one's bytes in base64",
    () =>
      Effect.gen(function* () {
        const call = yield* picoWith(id);
        const page = yield* call("pico/daemon/page");
        expect(page).toMatchObject({
          _tag: "Success",
          output: { id, files: [{ path: "index.html" }] },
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
});
