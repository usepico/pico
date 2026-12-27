import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { DaemonApi } from "@usepico/daemon/api";
import { Daemon } from "@usepico/ui/client";
import * as Schema from "effect/Schema";
import { type Pages, PageStatus } from "@usepico/ui-mobile/page-store";
import { type Handover, type Progress, update } from "@usepico/ui-mobile/updater";

const manifest = {
  id: "bbbbbbbbbbbb",
  files: [
    { path: "index.html", sha256: "a".repeat(64), size: 100, type: "text/html" },
    { path: "page.js", sha256: "b".repeat(64), size: 300, type: "text/javascript" },
    { path: "chunk-1.js", sha256: "c".repeat(64), size: 600, type: "text/javascript" },
  ],
};

// The app as a test sees it: what it holds, and each call the page made, in order.
const phone = (status: PageStatus, held: ReadonlyArray<string> = []) => {
  const calls: Array<string> = [];
  const pages: Pages = {
    status: Effect.succeed(status),
    begin: (page) =>
      Effect.sync(() => {
        calls.push(`begin ${page.id}`);
        return page.files.map(({ path }) => path).filter((path) => !held.includes(path));
      }),
    put: (id, path, base64) =>
      path === "page.js" && base64 === "tampered"
        ? Effect.fail("page.js failed its checksum")
        : Effect.sync(() => {
            calls.push(`put ${id} ${path}`);
          }),
    finish: (id) =>
      Effect.sync(() => {
        calls.push(`finish ${id}`);
      }),
    use: (id) =>
      Effect.sync(() => {
        calls.push(`use ${id}`);
      }),
    started: Effect.void,
    failed: () => Effect.void,
    showInstalled: Effect.void,
    showStored: Effect.void,
  };
  return { pages, calls };
};

const pico = (bytes: (path: string) => string = (path) => `bytes of ${path}`) =>
  Layer.succeed(Daemon, {
    call: (action: { readonly name: string }, input: unknown) =>
      action.name === DaemonApi.actions.page.name
        ? Effect.succeed(manifest)
        : Effect.succeed({ _tag: "File", base64: bytes((input as { path: string }).path) }),
    subscribe: () => {
      throw new Error("not used");
    },
  } as never);

const at = (shown: string | null, refused: PageStatus["refused"] = null): PageStatus => ({
  shown,
  refused,
  detour: false,
});

const handover = (calls: Array<string>, goes: Deferred.Deferred<void>): Handover => ({
  mayGo: Effect.succeed(true),
  moment: Effect.andThen(
    Effect.sync(() => calls.push("waits for the moment")),
    Deferred.await(goes),
  ),
  kept: Effect.sync(() => {
    calls.push("kept");
  }),
});

const run = (
  app: ReturnType<typeof phone>,
  goes: Deferred.Deferred<void>,
  tell: Array<Progress>,
  bytes?: (path: string) => string,
) =>
  update({
    pages: app.pages,
    handover: handover(app.calls, goes),
    progress: (next) => Effect.sync(() => void tell.push(next)),
  }).pipe(Effect.provide(pico(bytes)));

describe("the update of the page the phone shows", () => {
  it.effect(
    "fetches each file the phone does not hold, says how far it is, and swaps only after the moment and after what the page keeps is written",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"), ["index.html"]);
        const goes = yield* Deferred.make<void>();
        const tell: Array<Progress> = [];
        const fiber = yield* Effect.forkChild(run(app, goes, tell));
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
        expect(app.calls.filter((call) => call.startsWith("put")).toSorted()).toStrictEqual([
          "put bbbbbbbbbbbb chunk-1.js",
          "put bbbbbbbbbbbb page.js",
        ]);
        expect(app.calls).toContain("waits for the moment");
        expect(app.calls).not.toContain("use bbbbbbbbbbbb");
        yield* Deferred.succeed(goes, undefined);
        yield* Fiber.join(fiber);
        expect(app.calls.slice(-2)).toStrictEqual(["kept", "use bbbbbbbbbbbb"]);
        expect(tell[0]).toStrictEqual({ _tag: "Fetching", done: 0, total: 900 });
        expect(tell.at(-2)).toStrictEqual({ _tag: "Fetching", done: 900, total: 900 });
      }),
  );

  it.effect("fetches nothing and swaps nothing when pico runs with the page that is shown", () =>
    Effect.gen(function* () {
      const app = phone(at("bbbbbbbbbbbb"));
      const goes = yield* Deferred.make<void>();
      yield* run(app, goes, []);
      expect(app.calls).toStrictEqual([]);
    }),
  );

  it.effect("does not try a page again that the phone refused, until pico has another one", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa", { id: "bbbbbbbbbbbb", reason: "it did not start" }));
      const goes = yield* Deferred.make<void>();
      yield* run(app, goes, []);
      expect(app.calls).toStrictEqual([]);
    }),
  );

  it.effect("does not use a page when a file fails its checksum, and says why", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa"));
      const goes = yield* Deferred.make<void>();
      yield* Deferred.succeed(goes, undefined);
      const failure = yield* Effect.flip(
        run(app, goes, [], (path) => (path === "page.js" ? "tampered" : "fine")),
      );
      expect(failure).toBe("page.js failed its checksum");
      expect(app.calls.some((call) => call.startsWith("use") || call.startsWith("finish"))).toBe(
        false,
      );
    }),
  );
});

describe("what the app says of the pages it keeps", () => {
  it("is read as the app writes it, with no page shown for the page the app came with", () => {
    const decode = Schema.decodeUnknownSync(Schema.fromJsonString(PageStatus));
    expect(
      decode(
        '{"shown":null,"refused":{"id":"bbbbbbbbbbbb","reason":"it did not start"},"detour":false}',
      ),
    ).toStrictEqual({
      shown: null,
      refused: { id: "bbbbbbbbbbbb", reason: "it did not start" },
      detour: false,
    });
    expect(decode('{"shown":"aaaaaaaaaaaa","refused":null,"detour":true}')).toStrictEqual({
      shown: "aaaaaaaaaaaa",
      refused: null,
      detour: true,
    });
  });
});
