// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { click, fieldText, pressEnter, sessionId, settled } from "@usepico/composer-ui/testing";
import { InputId } from "@usepico/loop/api";
import { type Draft, DraftMessageState } from "@usepico/ui/client";
import { unsent } from "../test/composer.ts";
import { fable, newDraft, p, picoWith } from "../test/pico.ts";

const s = sessionId(1);
const idle = settled(() => false);

const withoutWorkspace = (text: string, model: typeof fable | null = fable) => {
  const draft = newDraft(s, text, model);
  return { ...draft, start: { workspace: null, model } };
};

const chooses = (draft: Draft): Draft => ({
  ...draft,
  start: draft.start === null ? null : { ...draft.start, workspace: p },
});

describe("a draft without a workspace", () => {
  it.effect(
    "asks the page for a workspace once instead of sending, however often send is pressed, and keeps its text",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([withoutWorkspace("hello")]);
        const { field, asked, ask } = yield* pico.window.show(s);
        pressEnter(field, {});
        pressEnter(field, {});
        yield* idle;
        expect([asked(), ask(), pico.calls]).toStrictEqual([1, 1, []]);
        expect([fieldText(field), (yield* pico.drafts.of(s)).messages]).toStrictEqual([
          "hello",
          [],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves its wait behind when the page opens another session, so that the other session asks for itself",
    () =>
      Effect.gen(function* () {
        const other = sessionId(2);
        const pico = yield* picoWith([
          withoutWorkspace("hello"),
          { ...withoutWorkspace("again"), session: other },
        ]);
        const { field, switchTo, asked, ask } = yield* pico.window.show(s);
        pressEnter(field, {});
        yield* idle;
        switchTo(other);
        yield* idle;
        pressEnter(field, {});
        yield* idle;
        expect([asked(), ask(), pico.calls]).toStrictEqual([2, 2, []]);
      }).pipe(Effect.scoped),
  );

  it.effect("does not ask while no model is chosen, or while there is nothing to send", () =>
    Effect.gen(function* () {
      const none = yield* picoWith([withoutWorkspace("hello", null)]);
      const first = yield* none.window.show(s);
      pressEnter(first.field, {});
      const blank = yield* picoWith([withoutWorkspace("  ")]);
      const second = yield* blank.window.show(s);
      pressEnter(second.field, {});
      yield* idle;
      expect([first.asked(), second.asked()]).toStrictEqual([0, 0]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends once when the page answers chosen, and not before", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([withoutWorkspace("hello")]);
      const { field, ask, answer } = yield* pico.window.show(s);
      pressEnter(field, {});
      pressEnter(field, {});
      yield* idle;
      yield* pico.drafts.update(s, chooses);
      yield* idle;
      expect(pico.calls).toStrictEqual([]);
      answer({ ask: ask(), outcome: "chosen" });
      yield* settled(() => pico.sent.length > 0);
      yield* idle;
      expect(pico.calls).toStrictEqual(["open", "create", "send"]);
      expect(pico.sent).toMatchObject([{ session: s, text: "hello" }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing when the page withdraws, even when the draft got a workspace from elsewhere meanwhile, nor for one chosen by hand after that",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([withoutWorkspace("hello")]);
        const { field, ask, answer } = yield* pico.window.show(s);
        pressEnter(field, {});
        yield* idle;
        yield* pico.drafts.update(s, chooses);
        answer({ ask: ask(), outcome: "withdrawn" });
        yield* idle;
        expect(pico.calls).toStrictEqual([]);
        yield* pico.drafts.update(s, (draft) => ({ ...draft, text: "later" }));
        yield* idle;
        expect([pico.calls, (yield* pico.drafts.of(s)).text]).toStrictEqual([[], "later"]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends nothing on chosen while the draft still has no workspace", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([withoutWorkspace("hello")]);
      const { field, ask, answer } = yield* pico.window.show(s);
      pressEnter(field, {});
      yield* idle;
      answer({ ask: ask(), outcome: "chosen" });
      yield* idle;
      expect([pico.calls, fieldText(field)]).toStrictEqual([[], "hello"]);
    }).pipe(Effect.scoped),
  );

  it.effect("takes an answer only for the ask it waits for", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([withoutWorkspace("hello")]);
      const { field, ask, answer } = yield* pico.window.show(s);
      answer({ ask: 1, outcome: "chosen" });
      yield* pico.drafts.update(s, chooses);
      yield* idle;
      expect(pico.calls).toStrictEqual([]);
      yield* pico.drafts.update(s, (draft) => ({
        ...draft,
        start: draft.start === null ? null : { ...draft.start, workspace: null },
      }));
      answer(null);
      pressEnter(field, {});
      yield* idle;
      expect(ask()).toBe(1);
      answer({ ask: 1, outcome: "withdrawn" });
      yield* idle;
      pressEnter(field, {});
      yield* idle;
      expect(ask()).toBe(2);
      yield* pico.drafts.update(s, chooses);
      yield* idle;
      expect(pico.calls).toStrictEqual([]);
      answer({ ask: 2, outcome: "chosen" });
      yield* settled(() => pico.sent.length > 0);
      expect(pico.sent).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses to start a session for a message that is retried without a workspace", () =>
    Effect.gen(function* () {
      const draft = withoutWorkspace("");
      const pico = yield* picoWith([
        {
          ...draft,
          messages: [
            {
              id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
              text: "hello",
              images: [],
              state: DraftMessageState.Failed({ reason: "lost the connection to pico/server" }),
            },
          ],
        },
      ]);
      const { element } = yield* pico.window.show(s);
      click(element, '[aria-label="Unsent message"] button');
      yield* settled(
        () => unsent(element)[0]?.lines[0] === "Sending failed: no workspace is selected.",
      );
      expect([unsent(element)[0]?.lines[0], pico.calls]).toStrictEqual([
        "Sending failed: no workspace is selected.",
        [],
      ]);
    }).pipe(Effect.scoped),
  );
});
