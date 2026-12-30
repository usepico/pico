// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  referenceOf,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { InputId } from "@usepico/loop/api";
import { type Draft, DraftImageId, DraftMessageState, Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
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

const inputId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001");

// A window whose Drafts holds the draft that change makes of an empty one, and reload, which loads
// pico/composer-ui again over the same Drafts.
const windowWith = (change: (draft: Draft) => Draft) =>
  Effect.gen(function* () {
    const live = yield* objectUrls;
    const daemon = yield* daemonDouble;
    const context = yield* Layer.build(memoryDrafts());
    const drafts = Context.get(context, Drafts);
    yield* drafts.attach(a, [fileOf("a.png")]);
    yield* drafts.update(a, change);
    // The window answers a while after it is asked.
    const late = Stream.unwrap(
      Effect.as(Effect.repeat(Effect.yieldNow, { times: 100 }), drafts.all),
    );
    const load = openWindow(daemon, undefined, Layer.succeed(Drafts, { ...drafts, all: late }));
    const first = yield* load;
    return { live, daemon, drafts, ...first, reload: Effect.andThen(first.unload, load) };
  });

const interrupted = (draft: Draft): Draft => ({
  ...draft,
  images: [],
  messages: [
    { id: inputId, text: "hi", images: draft.images, state: DraftMessageState.Interrupted() },
  ],
});
const notice = {
  lines: ["Sending failed: the window closed before pico answered", "hi"],
  images: ["a.png"],
};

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
        yield* idle;
        first.close();
        const other = yield* show(b);
        yield* idle;
        expect(fieldText(other.field)).toBe("");
        typeInto(other.field, "for b");
        yield* idle;
        other.close();
        expect(fieldText((yield* show(a)).field)).toBe("hello");
        expect(fieldText((yield* show(b)).field)).toBe("for b");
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
        const shown = () => [fieldText(messageField(element)), attached(element), unsent(element)];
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

        yield* idle;
        const failed = { lines: ["Sending failed: pico/server stopped", "hi"], images: [] };
        switchTo(a);
        yield* idle;
        expect(shown()).toStrictEqual(["next", ["a.png"], [failed]]);
        switchTo(b);
        yield* idle;
        expect(shown()).toStrictEqual(["for b", [], []]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the text of a draft that moved to a new id from the first render of that id, before Drafts.all tells of the move, and a key typed then adds to it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const held = Stream.concat(Stream.take(drafts.all, 1), Stream.never);
        const { show } = yield* openWindow(
          daemon,
          undefined,
          Layer.succeed(Drafts, { ...drafts, all: held }),
        );
        const first = yield* show(a);
        typeInto(first.field, "abc");
        yield* idle;
        expect(yield* drafts.move(a, b)).toBe(b);
        first.close();
        const moved = yield* show(b);
        expect(fieldText(moved.field)).toBe("abc");
        typeInto(moved.field, "abcd");
        yield* idle;
        expect((yield* drafts.of(b)).text).toBe("abcd");
      }).pipe(Effect.scoped),
  );

  it.effect("is still there after a while in which no composer shows", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const first = yield* show(a);
      typeInto(first.field, "hello");
      yield* idle;
      first.close();
      yield* idle;
      expect(fieldText((yield* show(a)).field)).toBe("hello");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps its images, which go with the text once", () =>
    Effect.gen(function* () {
      const { live, daemon, show } = yield* window;
      const first = yield* show(a);
      pick(first.element, [fileOf("a.png")]);
      first.close();
      const other = yield* show(b);
      yield* idle;
      expect(attached(other.element)).toStrictEqual([]);
      other.close();

      const again = yield* show(a);
      expect(attached(again.element)).toStrictEqual(["a.png"]);
      yield* settled(() => live.size === 1);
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
      yield* idle;
      first.close();
      yield* settled(() => daemon.sent.length === 1);
      const during = yield* show(a);
      expect([fieldText(during.field), attached(during.element)]).toStrictEqual(["", []]);
      during.close();
      yield* answerSend;
      yield* settled(() => live.size === 0);
      const { element, field } = yield* show(a);
      yield* idle;
      expect([fieldText(field), attached(element), unsent(element), live.size]).toStrictEqual([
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
        yield* idle;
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
        yield* settled(
          () => fieldText(right.field) === "hello" && attached(left.element).length === 1,
        );
        expect([fieldText(right.field), attached(left.element)]).toStrictEqual([
          "hello",
          ["a.png"],
        ]);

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
          expect([fieldText(field), attached(element), unsent(element)]).toStrictEqual([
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

describe("a draft the window's Drafts holds already", () => {
  it.effect("shows with the first composer, and typing goes on from it", () =>
    Effect.gen(function* () {
      const { daemon, drafts, show } = yield* windowWith((draft) => ({ ...draft, text: "hello" }));
      const { element, field } = yield* show(a);
      expect([fieldText(field), attached(element)]).toStrictEqual(["hello", ["a.png"]]);
      typeInto(field, `${fieldText(field)} you`);
      yield* idle;
      expect((yield* drafts.of(a)).text).toBe("hello you");
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length === 1);
      yield* idle;
      expect(daemon.sent).toMatchObject([{ text: "hello you", images: [refOf("a.png")] }]);
      expect(yield* drafts.of(a)).toMatchObject({ text: "", images: [], messages: [] });
    }).pipe(Effect.scoped),
  );

  it.effect("shows what another plugin changes in it, and goes once that plugin empties it", () =>
    Effect.gen(function* () {
      const { drafts, show } = yield* windowWith((draft) => draft);
      const { element, field } = yield* show(a);
      yield* drafts.update(a, (draft) => ({ ...draft, text: "from a template" }));
      yield* settled(() => fieldText(field) !== "");
      expect([fieldText(field), attached(element)]).toStrictEqual(["from a template", ["a.png"]]);
      yield* drafts.update(a, (draft) => ({ ...draft, text: "", images: [] }));
      yield* settled(() => fieldText(field) === "");
      expect([fieldText(field), attached(element)]).toStrictEqual(["", []]);
    }).pipe(Effect.scoped),
  );

  it.effect("says why pico refused an image whose draft another plugin wrote anew meanwhile", () =>
    Effect.gen(function* () {
      const { daemon, drafts, show } = yield* windowWith((draft) => ({ ...draft, images: [] }));
      const { element } = yield* show(a);
      const answer = yield* daemon.holdAddNext;
      yield* daemon.failAddNext(broken);
      pick(element, [fileOf("b.png")]);
      yield* settled(() => daemon.added.length === 1);
      yield* drafts.update(a, (draft) => ({
        ...draft,
        images: draft.images.map(({ id, name }) => ({ id, name })),
      }));
      yield* answer;
      yield* idle;
      expect([attached(element), refusals(element)]).toStrictEqual([
        [],
        ["b.png could not be attached: the image could not be decoded"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a message whose window closed before pico answered as unsent, sends it again only on Retry, with its id and image, and drops it on Discard",
    () =>
      Effect.gen(function* () {
        const { daemon, drafts, show, reload } = yield* windowWith(interrupted);
        const first = yield* show(a);
        yield* idle;
        expect([unsent(first.element), daemon.sent]).toStrictEqual([[notice], []]);
        click(first.element, retry);
        yield* settled(() => daemon.sent.length === 1);
        yield* idle;
        expect(daemon.sent).toStrictEqual([
          { session: a, id: inputId, text: "hi", images: [refOf("a.png")] },
        ]);
        expect(unsent(first.element)).toStrictEqual([]);
        first.close();

        yield* drafts.attach(a, [fileOf("a.png")]);
        yield* drafts.update(a, interrupted);
        const { element } = yield* (yield* reload).show(a);
        click(element, discard);
        yield* idle;
        expect([unsent(element), (yield* drafts.of(a)).messages]).toStrictEqual([[], []]);
        expect(daemon.sent).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("drops such a message once the session holds it", () =>
    Effect.gen(function* () {
      const { daemon, drafts, show } = yield* windowWith(interrupted);
      yield* daemon.record({ session: a, id: inputId, text: "hi" });
      const { element } = yield* show(a);
      yield* settled(() => unsent(element).length === 0);
      yield* idle;
      expect([unsent(element), (yield* drafts.of(a)).messages, daemon.sent]).toStrictEqual([
        [],
        [],
        [],
      ]);
    }).pipe(Effect.scoped),
  );
});

it.effect("says which image of a message can no longer be read, and keeps the rest to retry", () =>
  Effect.gen(function* () {
    const { daemon, show } = yield* windowWith((draft) => ({
      ...draft,
      text: "look",
      images: [...draft.images, { id: DraftImageId.make("gone"), name: "gone.png" }],
    }));
    const { element, field } = yield* show(a);
    pressEnter(field, {});
    yield* settled(() => unsent(element).length === 1);
    expect(unsent(element)).toStrictEqual([
      {
        lines: [
          "Sending failed: gone.png could not be attached: the image could not be read",
          "look",
        ],
        images: ["a.png"],
      },
    ]);
    click(element, retry);
    yield* settled(() => daemon.sent.length === 1);
    expect(daemon.sent).toMatchObject([{ text: "look", images: [refOf("a.png")] }]);
  }).pipe(Effect.scoped),
);

describe("messages sent one after another", () => {
  it.effect("wait for one that is being sent again", () =>
    Effect.gen(function* () {
      const { daemon, show } = yield* window;
      yield* daemon.answerNext(offline);
      const { element, field } = yield* show(a);
      typeInto(field, "first");
      pressEnter(field, {});
      yield* settled(() => unsent(element).length === 1);
      const answerRetry = yield* daemon.holdSendNext;
      click(element, retry);
      yield* settled(() => daemon.sent.length === 2);
      typeInto(field, "second");
      pressEnter(field, {});
      yield* idle;
      expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["first", "first"]);
      yield* answerRetry;
      yield* settled(() => daemon.sent.length === 3);
      expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["first", "first", "second"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "wait for one that pico/composer-ui sent before the window loaded it again, which shows as unsent there only once it failed",
    () =>
      Effect.gen(function* () {
        const { daemon, show, reload } = yield* windowWith((draft) => ({ ...draft, text: "hi" }));
        const first = yield* show(a);
        const answerSend = yield* daemon.holdSendNext;
        yield* daemon.answerNext(offline);
        pressEnter(first.field, {});
        yield* settled(() => daemon.sent.length === 1);
        first.close();
        const { element, field } = yield* (yield* reload).show(a);
        typeInto(field, "next");
        pressEnter(field, {});
        yield* idle;
        expect([unsent(element), daemon.sent.map(({ text }) => text)]).toStrictEqual([[], ["hi"]]);
        yield* answerSend;
        yield* settled(() => daemon.sent.length === 2 && unsent(element).length === 1);
        expect(unsent(element)).toStrictEqual([
          { lines: ["Sending failed: pico/server stopped", "hi"], images: ["a.png"] },
        ]);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hi", "next"]);
      }).pipe(Effect.scoped),
  );
});
