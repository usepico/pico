import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import type { Client } from "@usepico/server/protocol";
import { exists } from "@usepico/ui-mobile/existing";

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

const asking = (links: SubscriptionRef.SubscriptionRef<Link>, session: string) =>
  Effect.forkChild(exists({ links: SubscriptionRef.changes(links) })(session));

describe("whether pico has a session", () => {
  it.effect("says a deleted session is not there, and one that is there is", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({
        _tag: "Connected",
        client: pico(["01S1"]),
      });
      expect(yield* Fiber.join(yield* asking(links, "01S1"))).toBe(true);
      expect(yield* Fiber.join(yield* asking(links, "01GONE"))).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("waits for the connection however long it takes, and then answers", () =>
    Effect.gen(function* () {
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Connecting" });
      const fiber = yield* asking(links, "01GONE");
      yield* TestClock.adjust("10 minutes");
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* SubscriptionRef.set(links, { _tag: "Disconnected" });
      yield* TestClock.adjust("10 minutes");
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* SubscriptionRef.set(links, { _tag: "Connected", client: pico(["01S1"]) });
      expect(yield* Fiber.join(fiber)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("asks again on the next connection when the first cannot answer", () =>
    Effect.gen(function* () {
      const silent: Client = {
        call: () => Effect.never,
        subscribe: () => Effect.die("not used"),
      };
      const links = yield* SubscriptionRef.make<Link>({ _tag: "Connected", client: silent });
      const fiber = yield* asking(links, "01GONE");
      yield* TestClock.adjust("30 seconds");
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* SubscriptionRef.set(links, { _tag: "Connected", client: pico([]) });
      expect(yield* Fiber.join(fiber)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("does not answer when the connections end without one", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(exists({ links: Stream.empty })("01S1"));
      yield* TestClock.adjust("1 minute");
      expect(fiber.pollUnsafe()).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});
