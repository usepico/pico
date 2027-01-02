// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { InputId } from "@usepico/loop/api";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { DraftMessageState, noWorkspace } from "@usepico/ui/client";
import { attached, fileOf, pick, refusals, unsent } from "../test/composer.ts";
import { fable, newDraft, opus, p, picoWith, q } from "../test/pico.ts";

const s = sessionId(1);
const idle = settled(() => false);
const steps = ["open", "create", "send"];

const chooses = (model: typeof opus | typeof fable) => (draft: ReturnType<typeof newDraft>) => ({
  ...draft,
  start: draft.start === null ? null : { ...draft.start, model },
});

describe("the first message of a session pico does not have", () => {
  it.effect(
    "goes once pico has the session in the draft's workspace with its model, and then its images, which stay on the device until that",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        const { element, field } = yield* pico.window.show(s);
        pick(element, [fileOf("a.png")]);
        yield* settled(() => attached(element).length === 1);
        yield* idle;
        expect(pico.calls).toStrictEqual([]);
        const create = yield* pico.hold("create");
        pressEnter(field, {});
        yield* idle;
        expect(pico.calls).toStrictEqual(["open", "create"]);
        yield* create;
        yield* settled(() => pico.sent.length === 1);
        expect(pico.calls).toStrictEqual(["open", "create", "add", "send"]);
        expect(pico.sent).toMatchObject([{ session: s, text: "hello", images: [{ session: s }] }]);
        expect(pico.sessions.get(s)).toStrictEqual({ workspace: p, model: fable });
        yield* idle;
        expect(yield* pico.drafts.of(s)).toMatchObject({ start: null, text: "", messages: [] });
        typeInto(field, "again");
        pressEnter(field, {});
        yield* settled(() => pico.sent.length === 2);
        expect(pico.calls.slice(4)).toStrictEqual(["send"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a letter typed in the task of the Enter that sent the first message", () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([newDraft(s, "hello")]);
      const { field } = yield* pico.window.show(s);
      pressEnter(field, {});
      typeInto(field, "a");
      yield* settled(() => pico.sent.length === 1);
      yield* idle;
      expect([fieldText(field), (yield* pico.drafts.of(s)).text]).toStrictEqual(["a", "a"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "goes to no workspace when the draft chose none: pico/workspaces/open gets null, and a Retry after any lost answer sends it once, to one session",
    () =>
      Effect.gen(function* () {
        for (const step of steps)
          yield* Effect.gen(function* () {
            const pico = yield* picoWith([newDraft(s, "hello", fable, noWorkspace)]);
            const { element, field } = yield* pico.window.show(s);
            yield* pico.cutAfter(step);
            pressEnter(field, {});
            yield* settled(() => unsent(element).length === 1);
            click(element, '[aria-label="Unsent message"] button');
            yield* settled(() => unsent(element).length === 0);
            yield* idle;
            expect(new Set(pico.sent.map(({ id }) => id)).size).toBe(1);
            expect(pico.sessions.get(s)).toStrictEqual({ workspace: null, model: fable });
            expect(pico.sessions.size).toBe(1);
            expect((yield* pico.drafts.of(s)).start).toBeNull();
          }).pipe(Effect.scoped);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is sent once by a Retry, whichever call's answer was lost, and Retry goes on to the model chosen meanwhile",
    () =>
      Effect.gen(function* () {
        for (const [at, step] of steps.entries())
          yield* Effect.gen(function* () {
            const pico = yield* picoWith([newDraft(s, "hello")]);
            const { element, field } = yield* pico.window.show(s);
            yield* pico.cutAfter(step);
            pressEnter(field, {});
            yield* settled(() => unsent(element).length === 1);
            expect(unsent(element)[0]?.lines).toStrictEqual([
              "Sending failed: lost the connection to pico/server",
              "hello",
            ]);
            if (step === "open") yield* pico.drafts.update(s, chooses(opus));
            click(element, '[aria-label="Unsent message"] button');
            yield* settled(() => unsent(element).length === 0);
            yield* idle;
            expect(new Set(pico.sent.map(({ id }) => id)).size).toBe(1);
            expect(pico.sent).toHaveLength(at === 2 ? 2 : 1);
            expect(pico.sessions.get(s)?.model).toStrictEqual(step === "open" ? opus : fable);
            expect((yield* pico.drafts.of(s)).start).toBeNull();
          }).pipe(Effect.scoped);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes to the model chosen last, also when the user changes it while pico makes the session and again while pico changes it",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        const { field } = yield* pico.window.show(s);
        const [create, set] = [yield* pico.hold("create"), yield* pico.hold("set-model")];
        pressEnter(field, {});
        yield* settled(() => pico.calls.includes("create"));
        yield* pico.drafts.update(s, chooses(opus));
        yield* create;
        yield* settled(() => pico.calls.includes("set-model"));
        const last = { ...opus, effort: "low" };
        yield* pico.drafts.update(s, chooses(last));
        yield* set;
        yield* settled(() => pico.sent.length === 1);
        expect(pico.calls).toStrictEqual(["open", "create", "set-model", "set-model", "send"]);
        expect(pico.sessions.get(s)?.model).toStrictEqual(last);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its draft when pico refuses the workspace or the model, says why, and goes with the ones chosen then",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        pico.archived.add(p);
        pico.refused.add("fable");
        const { element, field } = yield* pico.window.show(s);
        const reason = () => unsent(element)[0]?.lines[0];
        const retry = () => click(element, '[aria-label="Unsent message"] button');
        pressEnter(field, {});
        yield* settled(() => reason() !== undefined);
        expect(reason()).toBe(
          "Sending failed: this workspace is archived. Choose another one, then retry.",
        );
        yield* pico.drafts.update(s, (draft) => ({
          ...draft,
          start: { workspace: q, model: fable },
        }));
        retry();
        yield* settled(() => reason()?.includes("ready") === true);
        expect(reason()).toBe("Sending failed: fable is not ready");
        expect((yield* pico.drafts.of(s)).start).toStrictEqual({ workspace: q, model: fable });

        // pico has the session in q since open answered.
        yield* pico.drafts.update(s, (draft) => ({
          ...draft,
          start: { workspace: p, model: opus },
        }));
        retry();
        yield* settled(() => reason()?.includes("already") === true);
        expect(reason()).toBe(
          "Sending failed: pico already put this session in the workspace shown now. Retry sends it there.",
        );
        expect((yield* pico.drafts.of(s)).start).toStrictEqual({ workspace: q, model: opus });
        retry();
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sessions.get(s)).toStrictEqual({ workspace: q, model: opus });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a model, on Send and on Enter, and both say so, which ends once one is chosen",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello", null)]);
        const { element, field } = yield* pico.window.show(s);
        const send = element.querySelector('button[type="submit"]');
        const described = (each: typeof send) => {
          const id = each?.getAttribute("aria-describedby");
          return id == null
            ? null
            : element.querySelector(`[id=${JSON.stringify(id)}]`)?.textContent;
        };
        const why = "Select a model to send the first message.";
        expect([described(send), described(messageField(element))]).toStrictEqual([why, why]);
        expect(send?.hasAttribute("disabled")).toBe(true);
        expect(pressEnter(field, {})).toBe(true);
        yield* idle;
        expect([pico.calls, fieldText(field)]).toStrictEqual([[], "hello"]);
        yield* pico.drafts.update(s, chooses(fable));
        yield* settled(() => send?.hasAttribute("disabled") === false);
        expect([described(send), element.textContent?.includes(why)]).toStrictEqual([null, false]);
        click(element, 'button[type="submit"]');
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sent[0]?.text).toBe("hello");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves its draft as one that failed when pico refuses all there is of it, so that no reader of Drafts takes it for one pico has, and the composer shows only why",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "")]);
        const { element, field } = yield* pico.window.show(s);
        pick(element, [fileOf("bad.png")]);
        yield* settled(() => attached(element).length === 1);
        yield* pico.failAddNext({ _tag: "Failed", message: "the image could not be decoded" });
        pressEnter(field, {});
        yield* settled(() => refusals(element).length === 1);
        const why = "bad.png could not be attached: the image could not be decoded";
        expect((yield* pico.drafts.of(s)).messages).toMatchObject([
          { text: "", images: [], state: DraftMessageState.Failed({ reason: why }) },
        ]);
        typeInto(field, "later");
        yield* settled(() => false);
        expect(yield* pico.drafts.of(s)).toMatchObject({
          start: null,
          text: "later",
          messages: [],
        });
        expect([refusals(element), unsent(element), pico.sent]).toStrictEqual([[why], [], []]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes ahead of a second one sent while pico makes the session, which is made once",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "first")]);
        const { field } = yield* pico.window.show(s);
        const create = yield* pico.hold("create");
        pressEnter(field, {});
        yield* settled(() => pico.calls.includes("create"));
        typeInto(field, "second");
        pressEnter(field, {});
        yield* idle;
        expect(pico.calls).toStrictEqual(["open", "create"]);
        yield* create;
        yield* settled(() => pico.sent.length === 2);
        expect(pico.sent.map(({ text }) => text)).toStrictEqual(["first", "second"]);
        expect(pico.calls).toStrictEqual(["open", "create", "send", "send"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds its session once pico lists it, though no answer of its making ever came, and is sent only by a Retry",
    () =>
      Effect.gen(function* () {
        const id = InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001");
        const pico = yield* picoWith([
          {
            ...newDraft(s, ""),
            messages: [{ id, text: "hello", images: [], state: DraftMessageState.Interrupted() }],
          },
        ]);
        const { element } = yield* pico.window.show(s);
        yield* idle;
        expect(pico.calls).toStrictEqual([]);
        pico.sessions.set(s, { workspace: p, model: opus });
        yield* pico.list(s);
        yield* settled(() => pico.calls.length > 2);
        yield* idle;
        expect(pico.calls).toStrictEqual(["open", "create", "set-model"]);
        expect((yield* pico.drafts.of(s)).start).toBeNull();
        expect(pico.sessions.get(s)?.model).toStrictEqual(fable);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sent).toMatchObject([{ id, text: "hello" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that pico has its session in another workspace than the one chosen meanwhile, also when nobody retried, and then goes there",
    () =>
      Effect.gen(function* () {
        const message = (last: string, text: string, state: DraftMessageState) => ({
          id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WV00${last}`),
          text,
          images: [],
          state,
        });
        const lost = DraftMessageState.Failed({ reason: "lost the connection to pico/server" });
        const draft = newDraft(s, "");
        const pico = yield* picoWith([
          {
            ...draft,
            start: { workspace: q, model: fable },
            messages: [
              message("1", "first", lost),
              message("2", "second", DraftMessageState.Interrupted()),
            ],
          },
        ]);
        const { element } = yield* pico.window.show(s);
        pico.sessions.set(s, { workspace: p, model: fable });
        yield* pico.list(s);
        yield* settled(() => pico.calls.includes("create"));
        yield* idle;
        const why =
          "Sending failed: pico already put this session in the workspace shown now. Retry sends it there.";
        expect(unsent(element).map(({ lines }) => lines)).toStrictEqual([
          [why, "first"],
          [why, "second"],
        ]);
        expect((yield* pico.drafts.of(s)).start).toBeNull();
        expect(pico.sent).toStrictEqual([]);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sent).toMatchObject([{ session: s, text: "first" }]);
        expect(pico.sessions.get(s)).toStrictEqual({ workspace: p, model: fable });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says so of the message it failed for, and not of one sent after it that is still on its way",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "first")]);
        pico.sessions.set(s, { workspace: q });
        const { element, field } = yield* pico.window.show(s);
        const [open, create] = [yield* pico.hold("open"), yield* pico.hold("create")];
        pressEnter(field, {});
        typeInto(field, "second");
        pressEnter(field, {});
        yield* settled(() => pico.calls.length === 1);
        yield* open;
        yield* settled(() => pico.calls.includes("create"));
        yield* idle;
        expect(unsent(element).map(({ lines }) => lines[1])).toStrictEqual(["first"]);
        const states = (yield* pico.drafts.of(s)).messages.map(({ state }) => state._tag);
        expect(states).toStrictEqual(["Failed", "Sending"]);
        yield* create;
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sent[0]?.text).toBe("second");
      }).pipe(Effect.scoped),
  );
});

describe("the draft of a session that pico deleted before its first message got there", () => {
  it.effect(
    "is sent by one Retry as one message of a new session with its image, model and workspace, and the tab that showed it shows it, with nothing about a deletion",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        yield* pico.unlist;
        const { element, field } = yield* pico.window.show(s);
        pick(element, [fileOf("a.png")]);
        yield* settled(() => attached(element).length === 1);
        yield* pico.cutAfter("create");
        pressEnter(field, {});
        yield* settled(() => unsent(element).length === 1);
        yield* pico.remove(s);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => pico.sent.length === 1);
        yield* idle;
        const [fresh] = [...pico.sessions.keys()];
        expect([...pico.sessions.keys()]).toHaveLength(1);
        expect(fresh).not.toBe(s);
        expect(pico.sessions.get(fresh ?? s)).toStrictEqual({ workspace: p, model: fable });
        expect(pico.sent).toMatchObject([
          { session: fresh, text: "hello", images: [{ session: fresh }] },
        ]);
        expect(pico.calls.filter((call) => call === "send")).toHaveLength(1);
        expect(yield* pico.drafts.of(s)).toMatchObject({
          session: fresh,
          start: null,
          messages: [],
        });
        expect(unsent(element)).toStrictEqual([]);
        expect(element.textContent?.toLowerCase()).not.toMatch(/delet|new session/u);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves once for Retry and Enter together, and sends every message of the draft once, in order, to the new session",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "first")]);
        yield* pico.remove(s);
        const { element, field } = yield* pico.window.show(s);
        const open = yield* pico.hold("open");
        pressEnter(field, {});
        typeInto(field, "second");
        pressEnter(field, {});
        yield* settled(() => pico.calls.length === 1);
        yield* open;
        yield* settled(() => pico.sent.length === 2);
        yield* idle;
        expect(pico.sent.map(({ text }) => text)).toStrictEqual(["first", "second"]);
        expect(new Set(pico.sent.map((input) => input.session)).size).toBe(1);
        expect(pico.sent[0]?.session).not.toBe(s);
        expect([...pico.sessions.keys()]).toStrictEqual([pico.sent[0]?.session]);
        expect(unsent(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves the draft when pico deletes the session between the two calls that make it, and sends its message to the new one",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        const { field } = yield* pico.window.show(s);
        const create = yield* pico.hold("create");
        pressEnter(field, {});
        yield* settled(() => pico.calls.includes("create"));
        yield* pico.remove(s);
        yield* create;
        yield* settled(() => pico.sent.length === 1);
        yield* idle;
        expect([...pico.sessions.keys()]).toStrictEqual([pico.sent[0]?.session]);
        expect(pico.sent[0]?.session).not.toBe(s);
        expect(pico.sent.map(({ text }) => text)).toStrictEqual(["hello"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the message, with a reason about the device and none about a deletion, when the device cannot store the move, and Retry sends it once the device can",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoWith([newDraft(s, "hello")]);
        yield* pico.remove(s);
        yield* pico.noRoom(true);
        const { element, field } = yield* pico.window.show(s);
        pressEnter(field, {});
        yield* settled(() => unsent(element).length === 1);
        expect(unsent(element)[0]?.lines).toStrictEqual([
          "Sending failed: this device cannot store the message, so it was not sent. Retry sends it again.",
          "hello",
        ]);
        expect(pico.sent).toStrictEqual([]);
        expect((yield* pico.drafts.of(s)).session).toBe(s);
        expect([...pico.sessions.keys()]).toStrictEqual([]);

        yield* pico.noRoom(false);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => pico.sent.length === 1);
        expect(pico.sent[0]?.session).not.toBe(s);
        expect(unsent(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("is not sent, and keeps its id, when pico lists no session for it", () =>
    Effect.gen(function* () {
      const id = InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001");
      const pico = yield* picoWith([
        {
          ...newDraft(s, ""),
          messages: [{ id, text: "hello", images: [], state: DraftMessageState.Interrupted() }],
        },
      ]);
      yield* pico.remove(s);
      yield* pico.window.show(s);
      pico.sessions.set(s, { workspace: p, model: opus });
      yield* pico.list(s);
      yield* settled(() => pico.calls.length > 0);
      yield* idle;
      expect(pico.sent).toStrictEqual([]);
      expect((yield* pico.drafts.of(s)).session).toBe(s);
    }).pipe(Effect.scoped),
  );
});

it.effect(
  "a message field asks for the focus, for a session pico does not have yet and for one it has",
  () =>
    Effect.gen(function* () {
      const pico = yield* picoWith([newDraft(s, "hello")]);
      const { field } = yield* pico.window.show(s);
      expect(field.hasAttribute("data-autofocus")).toBe(true);
      pressEnter(field, {});
      yield* settled(() => pico.sent.length === 1);
      yield* idle;
      expect(field.hasAttribute("data-autofocus")).toBe(true);
    }).pipe(Effect.scoped),
);
