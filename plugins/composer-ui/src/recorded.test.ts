// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { EntriesFailed } from "@usepico/ui/client";
import {
  attached,
  daemonDouble,
  fileOf,
  objectUrls,
  pick,
  show,
  unsent,
} from "../test/composer.ts";

const s1 = sessionId(1);
const offline = { _tag: "Offline", reason: "pico/server stopped" } as const;
const notice = (text: string, images: ReadonlyArray<string> = []) => ({
  lines: ["Sending failed: pico/server stopped", text],
  images,
});

const composer = Effect.gen(function* () {
  const live = yield* objectUrls;
  const daemon = yield* daemonDouble;
  const { element } = yield* show(daemon, s1);
  yield* settled(() => messageField(element) !== null);
  const field = messageField(element);
  if (field === null) throw new Error("no message field");
  // Types the text and presses Enter, and answers the input id the message went with.
  const send = (text: string) =>
    Effect.gen(function* () {
      const nth = daemon.sent.length;
      typeInto(field, text);
      yield* settled(() => fieldText(field) === text);
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length > nth);
      return daemon.sent[nth]?.id ?? "";
    });
  return { live, daemon, element, field, send };
});

// Lets the window's fibers run for a while, so that a notice that was going to change has changed.
const idle = settled(() => false);

describe("a message whose sending failed", () => {
  it.effect(
    "is no longer shown as unsent once the session holds it, and its files are given up, while the other unsent messages, the typed text and its images stay",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        yield* daemon.answerNext(offline);
        yield* daemon.answerNext(offline);
        pick(element, [fileOf("a.png")]);
        yield* settled(() => attached(element).length === 1);
        const first = yield* send("first");
        yield* send("second");
        yield* settled(() => unsent(element).length === 2);
        pick(element, [fileOf("b.png")]);
        typeInto(field, "a draft");
        yield* settled(() => attached(element).length === 1);
        expect(unsent(element)).toStrictEqual([notice("first", ["a.png"]), notice("second")]);

        yield* daemon.record({ session: s1, id: first, text: "first" });
        yield* settled(() => unsent(element).length < 2 && live.size === 1);
        yield* idle;
        expect(unsent(element)).toStrictEqual([notice("second")]);
        expect([fieldText(field), attached(element), [...live.values()]]).toStrictEqual([
          "a draft",
          ["b.png"],
          ["b.png"],
        ]);
        expect(daemon.sent).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves the focus where the user has it when the session holds the message", () =>
    Effect.gen(function* () {
      const { daemon, element, field, send } = yield* composer;
      yield* daemon.answerNext(offline);
      const id = yield* send("first");
      yield* settled(() => unsent(element).length === 1);
      const elsewhere = element.ownerDocument.createElement("button");
      element.ownerDocument.body.append(elsewhere);
      elsewhere.focus();
      yield* daemon.record({ session: s1, id, text: "first" });
      yield* settled(() => unsent(element).length === 0);
      yield* idle;
      expect(element.ownerDocument.activeElement).toBe(elsewhere);
      expect(element.ownerDocument.activeElement).not.toBe(field);
      elsewhere.remove();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is not shown as unsent when the session holds it before the failure arrives, on the first send or on a retry",
    () =>
      Effect.gen(function* () {
        const { daemon, element, send } = yield* composer;
        yield* daemon.recordNext;
        yield* daemon.answerNext(offline);
        yield* send("first");
        yield* idle;
        expect(unsent(element)).toStrictEqual([]);

        yield* daemon.answerNext(offline);
        yield* send("second");
        yield* settled(() => unsent(element).length === 1);
        expect(unsent(element)).toStrictEqual([notice("second")]);
        yield* daemon.recordNext;
        yield* daemon.answerNext(offline);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 3);
        yield* idle;
        expect(unsent(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays unsent while the session holds only the same text under another id and another kind of entry under its id, and Retry then sends it",
    () =>
      Effect.gen(function* () {
        const { daemon, element, send } = yield* composer;
        yield* daemon.answerNext(offline);
        const id = yield* send("hello");
        yield* settled(() => unsent(element).length === 1);
        yield* daemon.record({ session: s1, id: "01KDVDNB2B3W6KX8M3RXZ0Q4QA", text: "hello" });
        yield* daemon.record({ session: s1, id, text: "hello" }, "acme-note");
        yield* idle;
        expect(unsent(element)).toStrictEqual([notice("hello")]);

        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 2 && unsent(element).length === 0);
        expect(daemon.sent[1]).toStrictEqual({ session: s1, id, text: "hello" });
        expect(unsent(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays unsent when the session's entries cannot be read, and the composer goes on",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field, send } = yield* composer;
        yield* daemon.end(EntriesFailed.Failed({ message: "the disk is full" }));
        yield* daemon.answerNext(offline);
        yield* send("hello");
        yield* idle;
        expect(unsent(element)).toStrictEqual([notice("hello")]);
        yield* send("next");
        yield* settled(() => fieldText(field) === "");
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello", "next"]);
        expect(unsent(element)).toStrictEqual([notice("hello")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has the composer read the session's entries once to know its run, and once more while a message is unsent",
    () =>
      Effect.gen(function* () {
        const { daemon, element, send } = yield* composer;
        yield* send("sent");
        yield* idle;
        yield* settled(() => daemon.reads.open === 1);
        expect(daemon.reads).toStrictEqual({ opened: 1, open: 1 });
        yield* daemon.answerNext(offline);
        const id = yield* send("unsent");
        yield* settled(() => daemon.reads.open === 2);
        expect(daemon.reads).toStrictEqual({ opened: 2, open: 2 });
        yield* daemon.record({ session: s1, id, text: "unsent" });
        yield* settled(() => unsent(element).length === 0 && daemon.reads.open === 1);
        expect(daemon.reads).toStrictEqual({ opened: 2, open: 1 });
      }).pipe(Effect.scoped),
  );
});
