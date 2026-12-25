// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  messageField,
  pressEnter,
  referenceOf,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import {
  attached,
  daemonDouble,
  fileOf,
  objectUrls,
  openWindow,
  pick,
  refusals,
  unsent,
} from "../test/composer.ts";

const a = sessionId(1);
const b = sessionId(2);

const offline = { _tag: "Offline", reason: "pico/server stopped" } as const;
const broken = { _tag: "Failed", message: "the image could not be decoded" } as const;
const refOf = (name: string) => referenceOf({ session: a, data: new TextEncoder().encode(name) });

const retry = '[aria-label="Unsent message"] button';
const discard = '[aria-label="Unsent message"] button:last-of-type';

const window = Effect.gen(function* () {
  const live = yield* objectUrls;
  const daemon = yield* daemonDouble;
  return { live, daemon, ...(yield* openWindow(daemon)) };
});

// Lets the window's fibers run for a while, so that what was going to change has changed.
const idle = settled(() => false);

describe("the draft of a session", () => {
  it.effect(
    "is still there when its session shows again, and another session shown meanwhile has its own",
    () =>
      Effect.gen(function* () {
        const { show } = yield* window;
        const first = yield* show(a);
        typeInto(first.field, "hello");
        first.close();
        const other = yield* show(b);
        yield* idle;
        expect(other.field.value).toBe("");
        typeInto(other.field, "for b");
        other.close();
        expect((yield* show(a)).field.value).toBe("hello");
        expect((yield* show(b)).field.value).toBe("for b");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the one a mounted composer shows once it is given the session, with a message whose sending failed meanwhile",
    () =>
      Effect.gen(function* () {
        const { daemon, show } = yield* window;
        const answerSend = yield* daemon.holdSendNext;
        yield* daemon.answerNext(offline);
        const { element, field, switchTo } = yield* show(a);
        const shown = () => [messageField(element)?.value, attached(element), unsent(element)];
        typeInto(field, "hi");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        typeInto(field, "next");
        pick(element, [fileOf("a.png")]);
        yield* settled(() => attached(element).length === 1);

        switchTo(b);
        yield* idle;
        expect(shown()).toStrictEqual(["", [], []]);
        yield* answerSend;
        yield* idle;
        expect(shown()).toStrictEqual(["", [], []]);
        const current = messageField(element);
        if (current === null) throw new Error("no message field");
        typeInto(current, "for b");

        const failed = { lines: ["Sending failed: pico/server stopped", "hi"], images: [] };
        switchTo(a);
        yield* idle;
        expect(shown()).toStrictEqual(["next", ["a.png"], [failed]]);
        switchTo(b);
        yield* idle;
        expect(shown()).toStrictEqual(["for b", [], []]);
      }).pipe(Effect.scoped),
  );

  it.effect("is still there after a while in which no composer shows", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const first = yield* show(a);
      typeInto(first.field, "hello");
      first.close();
      yield* idle;
      expect((yield* show(a)).field.value).toBe("hello");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its images, whose files go with the text once and are given up when it is sent",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        const first = yield* show(a);
        pick(first.element, [fileOf("a.png")]);
        first.close();
        const other = yield* show(b);
        yield* idle;
        expect([attached(other.element), [...live.values()]]).toStrictEqual([[], ["a.png"]]);
        other.close();

        const again = yield* show(a);
        expect(attached(again.element)).toStrictEqual(["a.png"]);
        expect(again.element.querySelector("img")?.getAttribute("src")).toBe([...live.keys()][0]);
        typeInto(again.field, "look");
        pressEnter(again.field, {});
        yield* settled(() => daemon.sent.length > 0 && live.size === 0);
        yield* idle;
        expect(daemon.sent).toStrictEqual([
          { session: a, id: expect.any(String), text: "look", images: [refOf("a.png")] },
        ]);
        expect([daemon.added, live.size]).toStrictEqual([["a.png"], 0]);
      }).pipe(Effect.scoped),
  );

  it.effect("is empty when the session shows again after the message was sent", () =>
    Effect.gen(function* () {
      const { live, daemon, show } = yield* window;
      const answerSend = yield* daemon.holdSendNext;
      const first = yield* show(a);
      pick(first.element, [fileOf("a.png")]);
      typeInto(first.field, "hello");
      pressEnter(first.field, {});
      first.close();
      yield* settled(() => daemon.sent.length === 1);
      const during = yield* show(a);
      expect([during.field.value, attached(during.element)]).toStrictEqual(["", []]);
      during.close();
      yield* answerSend;
      yield* settled(() => live.size === 0);
      const { element, field } = yield* show(a);
      yield* idle;
      expect([field.value, attached(element), unsent(element), live.size]).toStrictEqual([
        "",
        [],
        [],
        0,
      ]);
      expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the message whose sending failed while another session showed, and Retry sends it once with the same id",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        const answerSend = yield* daemon.holdSendNext;
        yield* daemon.answerNext(offline);
        const first = yield* show(a);
        pick(first.element, [fileOf("a.png")]);
        typeInto(first.field, "hi");
        pressEnter(first.field, {});
        first.close();
        const other = yield* show(b);
        yield* settled(() => daemon.sent.length === 1);
        yield* answerSend;
        yield* idle;
        expect(unsent(other.element)).toStrictEqual([]);
        other.close();

        const { element } = yield* show(a);
        expect([unsent(element), [...live.values()]]).toStrictEqual([
          [{ lines: ["Sending failed: pico/server stopped", "hi"], images: ["a.png"] }],
          ["a.png"],
        ]);
        click(element, retry);
        yield* settled(() => daemon.sent.length === 2 && live.size === 0);
        yield* idle;
        expect(daemon.sent).toStrictEqual([daemon.sent[0], daemon.sent[0]]);
        expect([unsent(element), live.size]).toStrictEqual([[], 0]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a message again whose Retry failed after its composer closed, and the next Retry sends it",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        yield* daemon.answerNext(offline);
        const first = yield* show(a);
        pick(first.element, [fileOf("a.png")]);
        typeInto(first.field, "hi");
        pressEnter(first.field, {});
        yield* settled(() => unsent(first.element).length === 1);

        const answerRetry = yield* daemon.holdSendNext;
        yield* daemon.answerNext(broken);
        click(first.element, retry);
        yield* settled(() => daemon.sent.length === 2);
        first.close();
        yield* idle;
        yield* answerRetry;
        yield* idle;

        const { element } = yield* show(a);
        expect([unsent(element), [...live.values()]]).toStrictEqual([
          [{ lines: [`Sending failed: ${broken.message}`, "hi"], images: ["a.png"] }],
          ["a.png"],
        ]);
        click(element, retry);
        yield* settled(() => daemon.sent.length === 3 && live.size === 0);
        yield* idle;
        expect(daemon.sent).toStrictEqual([daemon.sent[0], daemon.sent[0], daemon.sent[0]]);
        expect(daemon.sent[0]?.images).toStrictEqual([refOf("a.png")]);
        expect([unsent(element), live.size]).toStrictEqual([[], 0]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "no longer has an unsent message that reached the session while another one showed",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        yield* daemon.answerNext(offline);
        const first = yield* show(a);
        pick(first.element, [fileOf("a.png")]);
        typeInto(first.field, "hi");
        pressEnter(first.field, {});
        yield* settled(() => unsent(first.element).length === 1);
        first.close();
        yield* settled(() => daemon.reads.open === 0);
        yield* daemon.record({ session: a, id: daemon.sent[0]?.id ?? "", text: "hi" });
        const { element } = yield* show(a);
        yield* settled(() => unsent(element).length === 0 && live.size === 0);
        expect([unsent(element), live.size, daemon.sent.length]).toStrictEqual([[], 0, 1]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says why pico refused an image while another session showed, without the image, and keeps the others",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        const answerFirst = yield* daemon.holdAddNext;
        const answerSecond = yield* daemon.holdAddNext;
        const first = yield* show(a);
        yield* daemon.failAddNext(broken);
        pick(first.element, [fileOf("bad.png"), fileOf("good.png")]);
        yield* settled(() => daemon.added.length === 2);
        first.close();
        const other = yield* show(b);
        yield* answerFirst;
        yield* answerSecond;
        yield* settled(() => live.size === 1);
        yield* idle;
        expect(refusals(other.element)).toStrictEqual([]);
        const { element, field } = yield* show(a);
        expect([refusals(element), attached(element), [...live.values()]]).toStrictEqual([
          ["bad.png could not be attached: the image could not be decoded"],
          ["good.png"],
          ["good.png"],
        ]);
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent[0]?.images).toStrictEqual([refOf("good.png")]);
        expect(daemon.added).toStrictEqual(["bad.png", "good.png"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one for all composers of the session: each shows what the other gets, and what both send, retry or discard goes once",
    () =>
      Effect.gen(function* () {
        const { live, daemon, show } = yield* window;
        const [left, right] = [yield* show(a), yield* show(a)];
        typeInto(left.field, "hello");
        pick(right.element, [fileOf("a.png")]);
        yield* settled(() => right.field.value === "hello" && attached(left.element).length === 1);
        expect([right.field.value, attached(left.element)]).toStrictEqual(["hello", ["a.png"]]);

        const answerSend = yield* daemon.holdSendNext;
        yield* daemon.answerNext(offline);
        pressEnter(left.field, {});
        pressEnter(right.field, {});
        yield* answerSend;
        yield* settled(() => unsent(left.element).length > 0 && unsent(right.element).length > 0);
        yield* idle;
        const message = {
          lines: ["Sending failed: pico/server stopped", "hello"],
          images: ["a.png"],
        };
        for (const { element, field } of [left, right])
          expect([field.value, attached(element), unsent(element)]).toStrictEqual([
            "",
            [],
            [message],
          ]);
        expect(daemon.sent).toHaveLength(1);

        const answerRetry = yield* daemon.holdSendNext;
        yield* daemon.answerNext(offline);
        click(left.element, retry);
        click(right.element, retry);
        yield* answerRetry;
        yield* idle;
        expect([daemon.sent.length, unsent(right.element)]).toStrictEqual([2, [message]]);

        click(left.element, discard);
        click(right.element, retry);
        yield* idle;
        expect([daemon.sent.length, live.size]).toStrictEqual([2, 0]);
        for (const { element } of [left, right]) expect(unsent(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("is sent while pico still adds the image of a message to another session", () =>
    Effect.gen(function* () {
      const { daemon, show } = yield* window;
      const answerAdd = yield* daemon.holdAddNext;
      const first = yield* show(a);
      pick(first.element, [fileOf("a.png")]);
      pressEnter(first.field, {});
      const other = yield* show(b);
      typeInto(other.field, "hello b");
      pressEnter(other.field, {});
      yield* settled(() => daemon.sent.length === 1);
      expect(daemon.sent.map(({ session }) => session)).toStrictEqual([b]);
      yield* answerAdd;
      yield* settled(() => daemon.sent.length === 2);
      expect(daemon.sent.map(({ session }) => session)).toStrictEqual([b, a]);
    }).pipe(Effect.scoped),
  );
});
