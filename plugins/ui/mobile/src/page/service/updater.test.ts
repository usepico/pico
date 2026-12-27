import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { DaemonApi } from "@usepico/daemon/api";
import { Daemon } from "@usepico/ui/client";
import * as Schema from "effect/Schema";
import { type Pages, PageStatus } from "@usepico/ui-mobile/page-store";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { Connection } from "@usepico/ui-page/front-end";
import { follow, type Handover, type Progress, swap, update } from "@usepico/ui-mobile/updater";

const manifest = {
  id: "bbbbbbbbbbbb",
  files: [
    { path: "index.html", sha256: "a".repeat(64), size: 100, type: "text/html" },
    { path: "page.js", sha256: "b".repeat(64), size: 300, type: "text/javascript" },
    { path: "chunk-1.js", sha256: "c".repeat(64), size: 600, type: "text/javascript" },
  ],
};

const at = (
  shown: string | null,
  refused: PageStatus["refused"] = null,
  ready: string | null = null,
): PageStatus => ({ shown, ready, refused, detour: false });

// The app as a test sees it: what it holds, and each call the page made, in order. finishes is how many times
// finish answers false before it answers true.
const phone = (status: PageStatus, held: ReadonlyArray<string> = [], finishes = 0) => {
  const calls: Array<string> = [];
  let waited = 0;
  let now = status;
  const pages: Pages = {
    status: Effect.sync(() => now),
    begin: (page) =>
      Effect.sync(() => {
        calls.push(`begin ${page.id}`);
        return page.files.map(({ path }) => path).filter((path) => !held.includes(path));
      }),
    put: (id, path, base64) =>
      path === "page.js" && base64 === "tampered"
        ? Effect.fail("page.js did not arrive whole")
        : Effect.sync(() => {
            calls.push(`put ${id} ${path}`);
          }),
    finish: (id) =>
      Effect.sync(() => {
        calls.push(`finish ${id}`);
        return waited++ >= finishes;
      }),
    offered: (id) =>
      Effect.sync(() => {
        calls.push(`offered ${id}`);
        if (now.ready !== null && now.ready !== id) now = { ...now, ready: null };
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

const pico = (
  bytes: (path: string) => string = (path) => `bytes of ${path}`,
  files = manifest,
  failures = { left: 0 },
  inFlight = { now: 0, most: 0 },
) =>
  Layer.succeed(Daemon, {
    call: (action: { readonly name: string }, input: unknown) =>
      action.name === DaemonApi.actions.page.name
        ? failures.left-- > 0
          ? Effect.fail({ _tag: "Failed", message: "pico is out of reach" })
          : Effect.succeed(files)
        : Effect.gen(function* () {
            inFlight.most = Math.max(inFlight.most, ++inFlight.now);
            yield* Effect.yieldNow.pipe(Effect.repeat({ times: 5 }));
            inFlight.now--;
            return { _tag: "File", base64: bytes((input as { path: string }).path) };
          }),
    subscribe: () => {
      throw new Error("not used");
    },
  } as never);

const run = (
  app: ReturnType<typeof phone>,
  tell: Array<Progress>,
  bytes?: (path: string) => string,
  ready: Array<string | null> = [],
) =>
  update({
    pages: app.pages,
    progress: (next) => Effect.sync(() => void tell.push(next)),
    ready: (id) => Effect.sync(() => void ready.push(id)),
  }).pipe(Effect.provide(pico(bytes)));

const moments = (calls: Array<string>, goes: Deferred.Deferred<void>): Handover => ({
  mayGo: Effect.succeed(true),
  moment: Effect.andThen(
    Effect.sync(() => calls.push("waits for the moment")),
    Deferred.await(goes),
  ),
  change: Effect.never,
  kept: Effect.sync(() => {
    calls.push("kept");
    return true;
  }),
});

const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));

describe("the update of the page the phone shows", () => {
  it.effect(
    "fetches each file the phone does not hold, says how far it is, makes the page whole, and says that it is ready",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"), ["index.html"]);
        const tell: Array<Progress> = [];
        const ready: Array<string | null> = [];
        yield* run(app, tell, undefined, ready);
        expect(app.calls.filter((call) => call.startsWith("put")).toSorted()).toStrictEqual([
          "put bbbbbbbbbbbb chunk-1.js",
          "put bbbbbbbbbbbb page.js",
        ]);
        expect(app.calls.slice(0, 2)).toStrictEqual(["offered bbbbbbbbbbbb", "begin bbbbbbbbbbbb"]);
        expect(app.calls.at(-1)).toBe("finish bbbbbbbbbbbb");
        expect(app.calls).not.toContain("use bbbbbbbbbbbb");
        expect(ready.filter((id) => id !== null)).toStrictEqual(["bbbbbbbbbbbb"]);
        expect(tell[0]).toStrictEqual({ _tag: "Fetching", done: 0, total: 900 });
        expect(tell.at(-2)).toStrictEqual({ _tag: "Fetching", done: 900, total: 900 });
      }),
  );

  it.effect("asks for up to six files at once", () =>
    Effect.gen(function* () {
      const many = {
        id: "bbbbbbbbbbbb",
        files: Array.from({ length: 20 }, (_, nth) => ({
          path: `file-${nth}.js`,
          sha256: "a".repeat(64),
          size: 10,
          type: "text/javascript",
        })),
      };
      const inFlight = { now: 0, most: 0 };
      yield* update({
        pages: phone(at("aaaaaaaaaaaa")).pages,
        progress: () => Effect.void,
        ready: () => Effect.void,
      }).pipe(Effect.provide(pico(undefined, many, undefined, inFlight)));
      expect(inFlight.most).toBe(6);
    }),
  );

  it.effect(
    "fetches nothing and says nothing is ready when pico runs with the page that is shown",
    () =>
      Effect.gen(function* () {
        const app = phone(at("bbbbbbbbbbbb"));
        const ready: Array<string | null> = [];
        yield* run(app, [], undefined, ready);
        expect(app.calls).toStrictEqual(["offered bbbbbbbbbbbb"]);
        expect(ready).toStrictEqual([null]);
      }),
  );

  it.effect("fetches nothing again for the page that is ready, and says that it waits", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa", null, "bbbbbbbbbbbb"));
      const ready: Array<string | null> = [];
      yield* run(app, [], undefined, ready);
      expect(app.calls).toStrictEqual(["offered bbbbbbbbbbbb"]);
      expect(ready.filter((id) => id !== null)).toStrictEqual(["bbbbbbbbbbbb"]);
    }),
  );

  it.effect(
    "drops the wait for the page that is ready when pico runs with the page that is shown again, and with another one",
    () =>
      Effect.gen(function* () {
        const back = phone(at("bbbbbbbbbbbb", null, "cccccccccccc"));
        const tell: Array<Progress> = [];
        const ready: Array<string | null> = [];
        yield* run(back, tell, undefined, ready);
        expect(ready).toStrictEqual([null]);
        expect(tell).toStrictEqual([{ _tag: "Idle" }]);
        const other = phone(at("aaaaaaaaaaaa", null, "cccccccccccc"));
        const fetched: Array<string | null> = [];
        yield* run(other, [], undefined, fetched);
        expect(fetched).toStrictEqual([null, "bbbbbbbbbbbb"]);
      }),
  );

  it.effect("does not try a page again that the phone refused, until pico has another one", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa", { id: "bbbbbbbbbbbb", reason: "it did not start" }));
      yield* run(app, []);
      expect(app.calls).toStrictEqual(["offered bbbbbbbbbbbb"]);
    }),
  );

  it.effect("does not make a page ready when a file does not arrive whole, and says why", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa"));
      const ready: Array<string | null> = [];
      const failure = yield* Effect.flip(
        run(app, [], (path) => (path === "page.js" ? "tampered" : "fine"), ready),
      );
      expect(failure).toBe("page.js did not arrive whole");
      expect(app.calls.some((call) => call.startsWith("finish"))).toBe(false);
      expect(ready).toStrictEqual([null]);
    }),
  );

  it.effect(
    "asks again each second while another page is on trial, before it says that the page is ready",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"), [], 2);
        const ready: Array<string | null> = [];
        const fiber = yield* Effect.forkChild(run(app, [], undefined, ready));
        yield* settle;
        expect(app.calls.filter((call) => call.startsWith("finish"))).toHaveLength(1);
        yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(fiber);
        expect(app.calls.filter((call) => call.startsWith("finish"))).toHaveLength(3);
        expect(ready.filter((id) => id !== null)).toStrictEqual(["bbbbbbbbbbbb"]);
      }),
  );
});

const connected = (links: Stream.Stream<{ readonly _tag: "Connected" | "Disconnected" }>) =>
  Layer.succeed(Connection, { links } as never);

describe("the follow of pico's page", () => {
  it.effect(
    "tries a failed fetch again by itself after a pause that grows, while the connection lasts, and stops after it",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"));
        const tell: Array<Progress> = [];
        const ready: Array<string | null> = [];
        const failures = { left: 3 };
        const links = yield* SubscriptionRef.make<{ readonly _tag: "Connected" | "Disconnected" }>({
          _tag: "Connected",
        });
        const fiber = yield* Effect.forkChild(
          follow({
            pages: app.pages,
            progress: (next) => Effect.sync(() => void tell.push(next)),
            ready: (id) => Effect.sync(() => void ready.push(id)),
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                pico(undefined, manifest, failures),
                connected(SubscriptionRef.changes(links)),
              ),
            ),
          ),
        );
        yield* settle;
        expect(tell).toStrictEqual([{ _tag: "Failed", reason: "pico is out of reach" }]);
        yield* TestClock.adjust("2 seconds");
        yield* settle;
        expect(tell).toHaveLength(2);
        // The second pause is longer than the first.
        yield* TestClock.adjust("2 seconds");
        yield* settle;
        expect(tell).toHaveLength(2);
        yield* TestClock.adjust("3 seconds");
        yield* settle;
        expect(tell).toHaveLength(3);
        yield* TestClock.adjust("15 seconds");
        yield* settle;
        expect(ready.filter((id) => id !== null)).toStrictEqual(["bbbbbbbbbbbb"]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect("starts again on the next connection after it was cut", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa"));
      const ready: Array<string | null> = [];
      const links = yield* SubscriptionRef.make<{ readonly _tag: "Connected" | "Disconnected" }>({
        _tag: "Disconnected",
      });
      const fiber = yield* Effect.forkChild(
        follow({
          pages: app.pages,
          progress: () => Effect.void,
          ready: (id) => Effect.sync(() => void ready.push(id)),
        }).pipe(Effect.provide(Layer.mergeAll(pico(), connected(SubscriptionRef.changes(links))))),
      );
      yield* settle;
      expect(ready).toStrictEqual([]);
      yield* SubscriptionRef.set(links, { _tag: "Connected" } as const);
      yield* settle;
      expect(ready.filter((id) => id !== null)).toStrictEqual(["bbbbbbbbbbbb"]);
      yield* Fiber.interrupt(fiber);
    }),
  );
});

describe("the swap to a page that is ready", () => {
  it.effect(
    "waits for the moment and for what the page keeps, and needs no connection to pico",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"));
        const goes = yield* Deferred.make<void>();
        const ready = yield* SubscriptionRef.make<string | null>("bbbbbbbbbbbb");
        // No Daemon and no Connection are provided: the types would not let swap ask for either.
        const fiber = yield* Effect.forkChild(
          swap({
            pages: app.pages,
            handover: moments(app.calls, goes),
            ready: SubscriptionRef.changes(ready),
          }),
        );
        yield* settle;
        expect(app.calls).toStrictEqual(["waits for the moment"]);
        yield* Deferred.succeed(goes, undefined);
        yield* settle;
        expect(app.calls).toStrictEqual(["waits for the moment", "kept", "use bbbbbbbbbbbb"]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect(
    "does not use the page when what the page keeps was not written in time, and tries at the next change",
    () =>
      Effect.gen(function* () {
        const app = phone(at("aaaaaaaaaaaa"));
        const writes = yield* Ref.make([false, true]);
        const change = yield* Deferred.make<void>();
        const ready = yield* SubscriptionRef.make<string | null>("bbbbbbbbbbbb");
        const handover: Handover = {
          mayGo: Effect.succeed(true),
          moment: Effect.void,
          change: Deferred.await(change),
          kept: Ref.modify(writes, ([next = true, ...rest]) => [next, rest]),
        };
        const fiber = yield* Effect.forkChild(
          swap({ pages: app.pages, handover, ready: SubscriptionRef.changes(ready) }),
        );
        yield* settle;
        expect(app.calls).toStrictEqual([]);
        yield* Deferred.succeed(change, undefined);
        yield* settle;
        expect(app.calls).toStrictEqual(["use bbbbbbbbbbbb"]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect("waits again when the page was touched while it wrote what it keeps", () =>
    Effect.gen(function* () {
      const app = phone(at("aaaaaaaaaaaa"));
      const mayGo = yield* Ref.make([false, true]);
      const ready = yield* SubscriptionRef.make<string | null>("bbbbbbbbbbbb");
      const handover: Handover = {
        mayGo: Ref.modify(mayGo, ([next = true, ...rest]) => [next, rest]),
        moment: Effect.void,
        change: Effect.never,
        kept: Effect.succeed(true),
      };
      const fiber = yield* Effect.forkChild(
        swap({ pages: app.pages, handover, ready: SubscriptionRef.changes(ready) }),
      );
      yield* settle;
      expect(app.calls).toStrictEqual(["use bbbbbbbbbbbb"]);
      expect(yield* Ref.get(mayGo)).toStrictEqual([]);
      yield* Fiber.interrupt(fiber);
    }),
  );
});

describe("what the app says of the pages it keeps", () => {
  it("is read as the app writes it, with no page shown for the page the app came with", () => {
    const decode = Schema.decodeUnknownSync(Schema.fromJsonString(PageStatus));
    expect(
      decode(
        '{"shown":null,"ready":"cccccccccccc","refused":{"id":"bbbbbbbbbbbb","reason":"it did not start"},"detour":false}',
      ),
    ).toStrictEqual({
      shown: null,
      ready: "cccccccccccc",
      refused: { id: "bbbbbbbbbbbb", reason: "it did not start" },
      detour: false,
    });
    expect(
      decode('{"shown":"aaaaaaaaaaaa","ready":null,"refused":null,"detour":true}'),
    ).toStrictEqual({
      shown: "aaaaaaaaaaaa",
      ready: null,
      refused: null,
      detour: true,
    });
  });
});
