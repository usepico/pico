// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { announcing } from "@usepico/conversation-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { type Line, Lines } from "@usepico/ui/client";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const said = (announcement: string | null) => ({ announcement }) as unknown as Line;

it.effect("says every turn, also a second one that says what the turn before it did", () =>
  Effect.gen(function* () {
    const lines = yield* Queue.unbounded<Line>();
    const layer = Layer.succeed(
      Lines,
      Lines.of({ of: () => Stream.fromQueue(lines) } as unknown as typeof Lines.Service),
    );
    const section = document.createElement("section");
    const scroller = document.createElement("div");
    section.append(scroller);
    document.body.append(section);
    const running = yield* Effect.forkChild(
      Effect.scoped(announcing(scroller, session)).pipe(Effect.provide(layer)),
      { startImmediately: true },
    );
    yield* Effect.yieldNow;
    const region = section.querySelector('[data-testid="conversation-ui/announcement"]');
    const added: Array<string> = [];
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) added.push(node.textContent ?? "");
    }).observe(region as Node, { childList: true });
    // B to version 1 of 2, and then A to version 1 of 2, with no change of the entries between the two.
    yield* Queue.offer(lines, said("Version 1 of 2"));
    yield* Effect.yieldNow;
    yield* Queue.offer(lines, said("Version 1 of 2"));
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    expect(added).toStrictEqual(["Version 1 of 2", "Version 1 of 2"]);
    yield* Queue.offer(lines, said(null));
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    expect(region?.textContent).toBe("");
    yield* Fiber.interrupt(running);
  }).pipe(Effect.scoped),
);
