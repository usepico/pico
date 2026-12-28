// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { click, pressEnter, sessionId, settled } from "@usepico/composer-ui/testing";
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
    "asks the page for a workspace at each send instead of sending, and keeps its text",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([withoutWorkspace("hello")]);
        const { field, asked } = yield* pico.window.show(s);
        pressEnter(field, {});
        pressEnter(field, {});
        yield* idle;
        expect([asked(), pico.calls]).toStrictEqual([2, []]);
        expect([field.value, (yield* pico.drafts.of(s)).messages]).toStrictEqual(["hello", []]);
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

  it.effect(
    "sends once when the page that was asked is done and the draft has a workspace, however often it asked",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([withoutWorkspace("hello")]);
        const { field, asking } = yield* pico.window.show(s);
        pressEnter(field, {});
        pressEnter(field, {});
        asking(true);
        yield* idle;
        yield* pico.drafts.update(s, chooses);
        yield* idle;
        expect(pico.calls).toStrictEqual([]);
        asking(false);
        yield* settled(() => pico.sent.length > 0);
        yield* idle;
        expect(pico.calls).toStrictEqual(["open", "create", "send"]);
        expect(pico.sent).toMatchObject([{ session: s, text: "hello" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing when the page gives up without a workspace, nor for one chosen by hand after that, and nothing for an asking it did not cause",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([withoutWorkspace("hello")]);
        const { field, asking } = yield* pico.window.show(s);
        asking(true);
        yield* idle;
        asking(false);
        yield* pico.drafts.update(s, chooses);
        yield* idle;
        expect(pico.calls).toStrictEqual([]);

        yield* pico.drafts.update(s, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: null },
        }));
        pressEnter(field, {});
        asking(true);
        yield* idle;
        asking(false);
        yield* idle;
        yield* pico.drafts.update(s, chooses);
        yield* idle;
        expect(pico.calls).toStrictEqual([]);
        expect((yield* pico.drafts.of(s)).text).toBe("hello");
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
