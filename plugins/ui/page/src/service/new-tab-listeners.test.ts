import { expect, it } from "@effect/vitest";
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
    expect(send("acme/a/box", request("s/1"))).toBe(false);
    yield* listenTo(listen, "acme/a/box", mine);
    yield* listenTo(listen, "acme/a/box", second);
    yield* listenTo(listen, "acme/b/box", other);
    expect(send("acme/a/box", request("s/2"))).toBe(true);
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
      expect(send("acme/a/box", request("s/1"))).toBe(true);
      yield* Fiber.interrupt(fiber);
      expect(send("acme/a/box", request("s/2"))).toBe(false);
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
    send("acme/a/box", request("s/1"));
    send("acme/a/box", request("s/2"));
    send("acme/a/box", request("s/3"));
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
