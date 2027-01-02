import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import { opened, start } from "@usepico/ui-mobile/stack";
import { openSessions } from "@usepico/ui-mobile/open-sessions";

const yields = Effect.yieldNow.pipe(Effect.repeat({ times: 10 }));

// A stack of pages like the page's: an open request makes a page on top, and the top page is told to whoever watches it.
const pages = Effect.gen(function* () {
  const top = yield* SubscriptionRef.make("home");
  const requests: Array<OpenRequest> = [];
  const wentBack: Array<string> = [];
  let stack = start;
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  return {
    top,
    requests,
    wentBack,
    stack: () => stack,
    open: (request: OpenRequest) => {
      requests.push(request);
      stack = opened(stack, request, `page-${requests.length}`);
      runSync(SubscriptionRef.set(top, stack.at(-1)?.id ?? "home"));
    },
    back: () => {
      wentBack.push(stack.at(-1)?.id ?? "");
    },
  };
});

describe("the sessions that the app's bar opens in the host's page", () => {
  it.effect("opens each session at once as a conversation tab, before pico is asked", () =>
    Effect.gen(function* () {
      const sessions = yield* Queue.unbounded<string>();
      const world = yield* pages;
      yield* openSessions(Stream.fromQueue(sessions), {
        ...world,
        exists: () => Effect.never,
      });
      yield* Queue.offer(sessions, "01S1");
      yield* Queue.offer(sessions, "01S2");
      yield* yields;
      expect(world.requests.map(({ props }) => props)).toStrictEqual([
        { session: "01S1" },
        { session: "01S2" },
      ]);
      expect(world.requests.map(({ feature, where }) => [feature, where])).toStrictEqual([
        ["pico/conversation-ui/conversation", "tab"],
        ["pico/conversation-ui/conversation", "tab"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("listens before its caller goes on, so that the page can say that it does", () =>
    Effect.gen(function* () {
      let listening = false;
      const sessions = Stream.unwrap(
        Effect.sync(() => {
          listening = true;
          return Stream.never;
        }),
      );
      const world = yield* pages;
      yield* openSessions(sessions, { ...world, exists: () => Effect.never });
      expect(listening).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("goes back from a session that pico does not have, and stays on one it has", () =>
    Effect.gen(function* () {
      const sessions = yield* Queue.unbounded<string>();
      const world = yield* pages;
      yield* openSessions(Stream.fromQueue(sessions), {
        ...world,
        exists: (session) => Effect.succeed(session === "01S1"),
      });
      yield* Queue.offer(sessions, "01S1");
      yield* yields;
      expect(world.wentBack).toStrictEqual([]);
      yield* Queue.offer(sessions, "01GONE");
      yield* yields;
      expect(world.wentBack).toStrictEqual(["page-2"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for the answer however long it takes, and does not go back for another page on top",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Queue.unbounded<string>();
        const answer = yield* Deferred.make<boolean>();
        const world = yield* pages;
        yield* openSessions(Stream.fromQueue(sessions), {
          ...world,
          exists: () => Deferred.await(answer),
        });
        yield* Queue.offer(sessions, "01GONE");
        yield* yields;
        world.open({ feature: "acme/todo/list", props: {}, where: "tab", caller: null });
        yield* Deferred.succeed(answer, false);
        yield* yields;
        expect(world.wentBack).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("stops asking pico once another page is on top of the session's", () =>
    Effect.gen(function* () {
      const sessions = yield* Queue.unbounded<string>();
      const world = yield* pages;
      let asking = 0;
      yield* openSessions(Stream.fromQueue(sessions), {
        ...world,
        exists: () =>
          Effect.sync(() => void (asking += 1)).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Effect.sync(() => void (asking -= 1))),
          ),
      });
      yield* Queue.offer(sessions, "01S1");
      yield* yields;
      expect(asking).toBe(1);
      world.open({ feature: "acme/todo/list", props: {}, where: "tab", caller: null });
      yield* yields;
      expect(asking).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not go back for a page that came on top while pico said the session is not there",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Queue.unbounded<string>();
        const world = yield* pages;
        yield* openSessions(Stream.fromQueue(sessions), {
          ...world,
          exists: () =>
            Effect.sync(() => {
              world.open({ feature: "acme/todo/list", props: {}, where: "tab", caller: null });
              return false;
            }),
        });
        yield* Queue.offer(sessions, "01GONE");
        yield* yields;
        expect(world.wentBack).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves one page for a session that is already open, and lands on its place in the stack",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Queue.unbounded<string>();
        const world = yield* pages;
        yield* openSessions(Stream.fromQueue(sessions), { ...world, exists: () => Effect.never });
        yield* Queue.offer(sessions, "01S1");
        yield* Queue.offer(sessions, "01S2");
        yield* Queue.offer(sessions, "01S1");
        yield* yields;
        expect(
          world
            .stack()
            .slice(1)
            .map(({ id }) => id),
        ).toStrictEqual(["page-1"]);
      }).pipe(Effect.scoped),
  );
});
