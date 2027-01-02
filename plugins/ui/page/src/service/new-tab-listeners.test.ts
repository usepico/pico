import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { NewTab, type NewTabRequest, PanelId } from "@usepico/ui/client";
import { makeNewTabListeners, newTabIn, type Plugin } from "@usepico/ui-page/front-end";
import * as Context from "effect/Context";

const request = (panel: string): NewTabRequest => ({
  panel: PanelId.make(panel),
  tabs: [],
});

const first = (values: Stream.Stream<string | null>) =>
  Effect.map(Stream.runHead(values), Option.getOrNull);

const noFallback = () => {};

const idle = Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));

const listenTo = (
  listen: (id: string) => Stream.Stream<NewTabRequest>,
  id: string,
  seen: Array<NewTabRequest>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Stream.runForEach(listen(id), (each) =>
      Effect.sync(() => void seen.push(each)),
    ).pipe(Effect.forkScoped);
    yield* idle;
    return fiber;
  });

it.effect("gives a request to the streams of its id only, and says whether one got it", () =>
  Effect.gen(function* () {
    const { send, listen } = makeNewTabListeners();
    const mine: Array<NewTabRequest> = [];
    const second: Array<NewTabRequest> = [];
    const other: Array<NewTabRequest> = [];
    expect(send("acme/a/box", request("s/1"), noFallback)).toBe(false);
    yield* listenTo(listen, "acme/a/box", mine);
    yield* listenTo(listen, "acme/a/box", second);
    yield* listenTo(listen, "acme/b/box", other);
    expect(send("acme/a/box", request("s/2"), noFallback)).toBe(true);
    yield* idle;
    expect(mine).toStrictEqual([request("s/2")]);
    expect(second).toStrictEqual([request("s/2")]);
    expect(other).toStrictEqual([]);
  }).pipe(Effect.scoped),
);

it.effect(
  "no longer counts a stream that ended, and does not replay a request to a later one",
  () =>
    Effect.gen(function* () {
      const { send, listen } = makeNewTabListeners();
      const seen: Array<NewTabRequest> = [];
      const fiber = yield* listenTo(listen, "acme/a/box", seen);
      expect(send("acme/a/box", request("s/1"), noFallback)).toBe(true);
      yield* Fiber.interrupt(fiber);
      expect(send("acme/a/box", request("s/2"), noFallback)).toBe(false);
      const later: Array<NewTabRequest> = [];
      yield* listenTo(listen, "acme/a/box", later);
      expect(later).toStrictEqual([]);
    }).pipe(Effect.scoped),
);

it.effect("keeps every request for a stream that is busy, in the order sent", () =>
  Effect.gen(function* () {
    const { send, listen } = makeNewTabListeners();
    const seen: Array<string> = [];
    const fiber = yield* Stream.runForEach(listen("acme/a/box"), (each) =>
      Effect.andThen(
        Effect.yieldNow,
        Effect.sync(() => void seen.push(each.panel)),
      ),
    ).pipe(Effect.forkScoped);
    yield* idle;
    send("acme/a/box", request("s/1"), noFallback);
    send("acme/a/box", request("s/2"), noFallback);
    send("acme/a/box", request("s/3"), noFallback);
    yield* idle;
    expect(seen).toStrictEqual(["s/1", "s/2", "s/3"]);
    yield* Fiber.interrupt(fiber);
  }).pipe(Effect.scoped),
);

const plugin = (picks: string | null): Plugin => ({
  _tag: "Loaded",
  plugin: "acme/mine",
  id: "a".repeat(64),
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: [NewTab.on("final", () => picks)],
  commands: [],
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
});

it.effect("the new-tab hook over a list of plugins is null until a handler names an id", () =>
  Effect.gen(function* () {
    expect(yield* first(newTabIn([]))).toBeNull();
    expect(yield* first(newTabIn([plugin(null)]))).toBeNull();
    expect(yield* first(newTabIn([plugin("acme/mine/box")]))).toBe("acme/mine/box");
  }),
);

it.effect(
  "keeps a request for an id whose root was retired for the next root's stream, and runs its fallback once if none comes",
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      const { send, root } = makeNewTabListeners();
      const fallen: Array<string> = [];
      const old: Array<NewTabRequest> = [];
      const fresh: Array<NewTabRequest> = [];
      const first = root();
      yield* listenTo(first.listen, "acme/a/box", old);
      first.retire();
      expect(send("acme/a/box", request("s/1"), () => fallen.push("s/1"))).toBe(true);
      yield* listenTo(root().listen, "acme/a/box", fresh);
      expect([old, fresh, fallen]).toStrictEqual([[], [request("s/1")], []]);

      const second = root();
      yield* listenTo(second.listen, "acme/b/box", old);
      second.retire();
      expect(send("acme/b/box", request("s/2"), () => fallen.push("s/2"))).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(fallen).toStrictEqual(["s/2"]);
      expect(send("acme/b/box", request("s/3"), noFallback)).toBe(false);
      expect(old).toStrictEqual([]);
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())), Effect.scoped),
);

it.effect(
  "is busy from a request given to a stream until the stream comes back for the next one",
  () =>
    Effect.gen(function* () {
      const { send, root } = makeNewTabListeners();
      const mine = root();
      const gate = yield* Deferred.make<void>();
      const seen: Array<string> = [];
      yield* Stream.runForEach(mine.listen("acme/a/box"), (each) =>
        Effect.andThen(
          Deferred.await(gate),
          Effect.sync(() => void seen.push(each.panel)),
        ),
      ).pipe(Effect.forkScoped);
      yield* idle;
      expect(mine.busy()).toBe(false);

      send("acme/a/box", request("s/1"), noFallback);
      yield* idle;
      expect([mine.busy(), seen]).toStrictEqual([true, []]);
      yield* Deferred.succeed(gate, undefined);
      yield* mine.whenIdle;
      expect([mine.busy(), seen]).toStrictEqual([false, ["s/1"]]);
    }).pipe(Effect.scoped),
);

it.effect("waits a full second for each parked request, whatever retired before it", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { send, root } = makeNewTabListeners();
    const fallen: Array<string> = [];
    const first = root();
    yield* listenTo(first.listen, "acme/a/box", []);
    first.retire();
    vi.advanceTimersByTime(500);
    const second = root();
    yield* listenTo(second.listen, "acme/a/box", []);
    second.retire();
    vi.advanceTimersByTime(100);
    send("acme/a/box", request("s/1"), () => fallen.push("s/1"));
    vi.advanceTimersByTime(500);
    expect(send("acme/a/box", request("s/2"), noFallback)).toBe(true);
    vi.advanceTimersByTime(499);
    expect(fallen).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(fallen).toStrictEqual(["s/1"]);
  }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())), Effect.scoped),
);

it.effect(
  "gives the next root the requests a retired root had not read, and none that another root holds",
  () =>
    Effect.gen(function* () {
      const { send, root } = makeNewTabListeners();
      const old = root();
      const other = root();
      const gate = yield* Deferred.make<void>();
      const seen: Array<string> = [];
      yield* Stream.runForEach(old.listen("acme/a/box"), (each) =>
        Effect.andThen(
          Deferred.await(gate),
          Effect.sync(() => void seen.push(each.panel)),
        ),
      ).pipe(Effect.forkScoped);
      const shared: Array<NewTabRequest> = [];
      yield* listenTo(other.listen, "acme/a/box", shared);
      send("acme/a/box", request("s/1"), noFallback);
      yield* idle;
      send("acme/a/box", request("s/2"), noFallback);
      yield* idle;
      expect([old.busy(), seen, shared.map((each) => each.panel)]).toStrictEqual([
        true,
        [],
        ["s/1", "s/2"],
      ]);

      old.retire();
      const fresh: Array<NewTabRequest> = [];
      yield* listenTo(root().listen, "acme/a/box", fresh);
      expect(fresh).toStrictEqual([]);
    }).pipe(Effect.scoped),
);

it.effect("parks a request nobody else holds when its root is taken out before it read it", () =>
  Effect.gen(function* () {
    const { send, root } = makeNewTabListeners();
    const old = root();
    const gate = yield* Deferred.make<void>();
    yield* Stream.runForEach(old.listen("acme/a/box"), () => Deferred.await(gate)).pipe(
      Effect.forkScoped,
    );
    yield* idle;
    send("acme/a/box", request("s/1"), noFallback);
    yield* idle;
    send("acme/a/box", request("s/2"), noFallback);
    old.retire();
    const fresh: Array<NewTabRequest> = [];
    yield* listenTo(root().listen, "acme/a/box", fresh);
    expect(fresh).toStrictEqual([request("s/2")]);
  }).pipe(Effect.scoped),
);
