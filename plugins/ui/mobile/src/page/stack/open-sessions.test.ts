import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import { opened, start } from "@usepico/ui-mobile/stack";
import { openSessions } from "@usepico/ui-mobile/open-sessions";

describe("the sessions that the app's bar opens in the host's page", () => {
  it.effect("opens each session once as a conversation tab, and again for another one", () =>
    Effect.gen(function* () {
      const sessions = yield* Queue.unbounded<string>();
      const requests: Array<OpenRequest> = [];
      yield* openSessions(Stream.fromQueue(sessions), (request) => requests.push(request));
      yield* Queue.offer(sessions, "01S1");
      yield* Queue.offer(sessions, "01S2");
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 5 }));
      expect(requests).toStrictEqual([
        {
          feature: "pico/conversation-ui/conversation",
          props: { session: "01S1" },
          where: "tab",
          caller: null,
        },
        {
          feature: "pico/conversation-ui/conversation",
          props: { session: "01S2" },
          where: "tab",
          caller: null,
        },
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
      yield* openSessions(sessions, () => {});
      expect(listening).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves one page for a session that is already open, and lands on its place in the stack",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Queue.unbounded<string>();
        const requests: Array<OpenRequest> = [];
        yield* openSessions(Stream.fromQueue(sessions), (request) => requests.push(request));
        yield* Queue.offer(sessions, "01S1");
        yield* Queue.offer(sessions, "01S2");
        yield* Queue.offer(sessions, "01S1");
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 5 }));
        const stack = requests.reduce(
          (now, request, n) => opened(now, request, `page-${n}`),
          start,
        );
        expect(stack.slice(1).map(({ id }) => id)).toStrictEqual(["page-0"]);
      }).pipe(Effect.scoped),
  );
});
