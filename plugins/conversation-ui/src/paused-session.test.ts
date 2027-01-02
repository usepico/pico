// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import type { Element as DomElement } from "happy-dom";
import {
  daemonDouble,
  entry,
  idle,
  model,
  reply,
  rowsOf,
  said,
  show,
} from "../test/conversation.ts";

const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

const lineOf = (element: DomElement) =>
  element.querySelector("[data-testid='conversation-ui/paused']");
const stop = (element: DomElement) =>
  [...element.querySelectorAll("button")].find(({ textContent }) => textContent === "Stop") ?? null;
const press = (button: DomElement | null) => {
  if (button === null) throw new Error("no Stop button");
  (button as unknown as { click: () => void }).click();
};

const work = [
  entry(s1, "model", { model }, "model", 1_000),
  said("fix it", 2_000),
  entry(s1, "run-start", {}, null, 3_000),
  reply(5_000, [{ type: "call", id: "call-1", name: "bash", input: { command: "ls" } }]),
  entry(s1, "tool-result", { call: "call-1", failed: false, text: "a.ts" }, null, 6_000),
];

describe("the conversation of a paused session", () => {
  it.effect(
    "ends with Paused and a Stop button while pico/loop/states says it is paused, once, and not for another session",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          entry(s1, "model", { model }, "model", 1_000),
          said("fix it", 2_000),
          entry(s1, "run-start", {}, null, 3_000),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length > 0);
        yield* idle;
        expect(lineOf(element)).toBeNull();
        yield* daemon.paused([s2]);
        yield* idle;
        expect(lineOf(element)).toBeNull();
        yield* daemon.paused([s1, s2]);
        yield* settled(() => lineOf(element) !== null);
        expect(element.querySelectorAll("[data-testid='conversation-ui/paused']")).toHaveLength(1);
        expect(lineOf(element)?.textContent).toBe("Paused. Send a message to go on.Stop");
        const column = lineOf(element)?.parentElement;
        expect(column?.lastElementChild).toBe(lineOf(element));
        press(stop(element));
        yield* settled(() => lineOf(element) === null);
        expect(daemon.interrupts).toStrictEqual([s1]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows why Stop failed, and keeps the line", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(work);
      yield* daemon.paused([s1]);
      yield* daemon.failInterrupt({ _tag: "Offline", reason: "lost the connection" });
      const { element } = yield* show(daemon, s1);
      yield* settled(() => lineOf(element) !== null);
      press(stop(element));
      yield* settled(() => element.querySelector("[role='alert']") !== null);
      expect(element.querySelector("[role='alert']")?.textContent).toBe(
        "Stopping failed: lost the connection",
      );
      expect(lineOf(element)).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads Worked for the time up to its last entry in an open steps row of a paused run, and Working while it is not paused",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(work);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length > 0);
        expect(rowsOf(element).some((row) => row.includes("Working"))).toBe(true);
        yield* daemon.paused([s1]);
        yield* settled(() => rowsOf(element).some((row) => row.includes("Worked for 4s")));
        expect(rowsOf(element).some((row) => row.includes("Working"))).toBe(false);
      }).pipe(Effect.scoped),
  );
});
