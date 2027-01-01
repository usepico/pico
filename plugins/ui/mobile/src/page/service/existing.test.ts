import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import type { Client } from "@usepico/server/protocol";
import { existing } from "@usepico/ui-mobile/existing";

type Link =
  | { readonly _tag: "Connecting" | "Disconnected" }
  | { readonly _tag: "Connected"; readonly client: Client };

// A pico that has these sessions and answers the way pico/transcript/session does: null for one it does not have.
const pico = (has: ReadonlyArray<string>, asked: Array<string> = []): Client => ({
  call: (_action, input) =>
    Effect.sync(() => {
      const { session } = input as { session: string };
      asked.push(session);
      return { _tag: "Success", output: has.includes(session) ? { id: session } : null } as never;
    }),
  subscribe: () => Effect.die("not used"),
});

const opened = (links: SubscriptionRef.SubscriptionRef<Link>, sessions: ReadonlyArray<string>) =>
  Effect.forkChild(
    Stream.runCollect(
      existing(Stream.fromIterable(sessions), { links: SubscriptionRef.changes(links) }),
    ),
  );

describe("the sessions that still exist", () => {
  it.effect("drops a session that was deleted, and keeps one that is there", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({
        _tag: "Connected",
        client: pico(["01S1"]),
      });
      const fiber = yield* opened(links, ["01S1", "01GONE"]);
      expect(yield* Fiber.join(fiber)).toStrictEqual(["01S1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits for a connection that is not there yet, and then drops a deleted session", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Connecting" });
      const fiber = yield* opened(links, ["01GONE", "01S1"]);
      yield* TestClock.adjust("2 seconds");
      yield* SubscriptionRef.set(links, { _tag: "Connected", client: pico(["01S1"]) });
      expect(yield* Fiber.join(fiber)).toStrictEqual(["01S1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("opens the session all the same when no connection comes within 5 seconds", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Connecting" });
      const fiber = yield* opened(links, ["01S1"]);
      yield* TestClock.adjust("6 seconds");
      expect(yield* Fiber.join(fiber)).toStrictEqual(["01S1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("opens the session at once when the pico is not connected", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Disconnected" });
      const fiber = yield* opened(links, ["01S1"]);
      expect(yield* Fiber.join(fiber)).toStrictEqual(["01S1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("opens a session all the same when the pico does not answer the question", () =>
    Effect.gen(function* () {
      const silent: Client = {
        call: () => Effect.never,
        subscribe: () => Effect.die("not used"),
      };
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Connected", client: silent });
      const fiber = yield* opened(links, ["01S1"]);
      yield* TestClock.adjust("6 seconds");
      expect(yield* Fiber.join(fiber)).toStrictEqual(["01S1"]);
    }).pipe(Effect.scoped),
  );
});
