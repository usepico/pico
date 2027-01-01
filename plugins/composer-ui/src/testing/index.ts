// Drives pico/composer-ui's message field in a happy-dom element, over a double of pico/loop/send
// and pico/images/add that records each call and gives the answers a test queues.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as TestClock from "effect/testing/TestClock";
import { ImageHash } from "@usepico/images/api";
import { SessionId } from "@usepico/transcript/api";
import type { DaemonFailed } from "@usepico/ui/client";
import type { Element as DomElement, Window } from "happy-dom";

import { Change, ChangeDraft, drafts, SessionDraft } from "../ui/drafts.ts";

export { default as composerUi } from "@usepico/composer-ui/ui";
export { buttonOf, openRun } from "../ui/run.ts";
export { isPlainClick } from "../ui/field/pointing.ts";
export {
  docOf,
  lineOf,
  offsetAt,
  offsetIn,
  posAt,
  sliceOf,
  snappedToWord,
  takesDraft,
  textOf,
  textOfSlice,
} from "../ui/field/text.ts";

// What the composers of a window change and show its drafts through. type and submit are the bodies of
// the Commands that a key in the field and Enter run.
export const composerDrafts = Effect.map(Layer.build(drafts), (context) => ({
  type: (session: SessionId, text: string) =>
    Context.get(
      context,
      ChangeDraft,
    )({
      session,
      change: Change.Typed({ text }),
    }) as Effect.Effect<unknown>,
  submit: (session: SessionId) =>
    Context.get(
      context,
      ChangeDraft,
    )({ session, change: Change.Submitted() }) as Effect.Effect<unknown>,
  shown: (session: SessionId) =>
    Context.get(context, AtomRegistry.AtomRegistry).get(SessionDraft.family(session)),
}));

export type SendInput = {
  readonly session: string;
  readonly id: string;
  readonly text: string;
  readonly images?: ReadonlyArray<unknown>;
};
type AddInput = { readonly session: string; readonly data: Uint8Array };
export type SendAnswer =
  | { readonly _tag: "Sent"; readonly seq: number }
  | { readonly _tag: "Duplicate"; readonly seq: number }
  | { readonly _tag: "NoSession" }
  | DaemonFailed;

export const sessionId = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);

// The reference pico/images/add answers for the bytes when no answer is queued.
export const referenceOf = ({ session, data }: AddInput) => ({
  session,
  hash: ImageHash.make(new Bun.CryptoHasher("sha256").update(data).digest("hex")),
  mime: "image/png",
  width: 40,
  height: 30,
});

type TakeBackInput = { readonly session: string; readonly id: string; readonly after: number };

export type TakeBackAnswer =
  | { readonly _tag: "TakenBack" }
  | { readonly _tag: "NotAPlace" }
  | { readonly _tag: "NoSession" }
  | DaemonFailed;

export type InterruptAnswer =
  | { readonly _tag: "Interrupted"; readonly seq: number }
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Defect" }
  | DaemonFailed;

// call stands in for Daemon's; a send answers Sent, and an interrupt answers Interrupted, when no answer is queued.
export const sendDouble = () => {
  const sent: Array<SendInput> = [];
  const added: Array<string> = [];
  const answers: Array<SendAnswer> = [];
  const failures: Array<DaemonFailed> = [];
  const interrupted: Array<string> = [];
  const takenBack: Array<TakeBackInput> = [];
  const takeBackAnswers: Array<TakeBackAnswer> = [];
  // The name of each action called, in the order of the calls.
  const calls: Array<string> = [];
  const interruptAnswers: Array<InterruptAnswer> = [];
  const holds: Array<Deferred.Deferred<void>> = [];
  const sendHolds: Array<Deferred.Deferred<void>> = [];
  const send = (input: SendInput) => {
    sent.push(input);
    const hold = sendHolds.shift();
    const next = answers.shift() ?? { _tag: "Sent", seq: 1 };
    const answer = "message" in next || "reason" in next ? Effect.fail(next) : Effect.succeed(next);
    return hold === undefined ? answer : Effect.andThen(Deferred.await(hold), answer);
  };
  let away = false;
  let refusing: DaemonFailed | null = null;
  const asked: Array<string> = [];
  const offline = Effect.fail<DaemonFailed>({ _tag: "Offline", reason: "lost the connection" });
  const interruptHolds: Array<Deferred.Deferred<void>> = [];
  const interrupt = ({ session }: { readonly session: string }) =>
    Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
      if (away) return offline;
      interrupted.push(session);
      const next = interruptAnswers.shift() ?? { _tag: "Interrupted", seq: 1 };
      const answer =
        next._tag === "Defect"
          ? Effect.die("the double's interrupt broke")
          : "message" in next || "reason" in next
            ? Effect.fail(next)
            : Effect.succeed(next);
      const hold = interruptHolds.shift();
      return hold === undefined ? answer : Effect.andThen(Deferred.await(hold), answer);
    });
  const takeBack = (input: TakeBackInput) => {
    takenBack.push(input);
    const next = takeBackAnswers.shift() ?? { _tag: "TakenBack" };
    return "message" in next || "reason" in next ? Effect.fail(next) : Effect.succeed(next);
  };
  // The session holds an entry at every seq from 0 to its newest, as a session of this window's own.
  let newest = Number.POSITIVE_INFINITY;
  const entriesBefore = (read: { before: number; limit: number }) => {
    const top = Math.min(read.before - 1, newest);
    const seqs = Array.from({ length: Math.max(0, top + 1) }, (_, n) => top - n);
    return Effect.succeed({ entries: seqs.slice(0, read.limit).map((seq) => ({ seq })), last: 0 });
  };
  const read: Array<{ readonly session: string; readonly hash: string }> = [];
  const modelHolds: Array<Deferred.Deferred<void>> = [];
  const model = ({ session }: { readonly session: string }): Effect.Effect<unknown, DaemonFailed> =>
    Effect.suspend(() => {
      asked.push(session);
      const hold = modelHolds.shift();
      if (hold !== undefined) return Effect.andThen(Deferred.await(hold), model({ session }));
      return away
        ? offline
        : refusing
          ? Effect.fail(refusing)
          : Effect.succeed({ _tag: "NoSession" });
    });
  // Adds the image whose bytes are the text, which added holds.
  const add = (input: AddInput) => {
    added.push(new TextDecoder().decode(input.data));
    const hold = holds.shift();
    const failure = failures.shift();
    const answer =
      failure === undefined
        ? Effect.succeed({ ...referenceOf(input), source: { width: 80, height: 60 } })
        : Effect.fail(failure);
    return hold === undefined ? answer : Effect.andThen(Deferred.await(hold), answer);
  };
  const readImage = (input: { readonly session: string; readonly hash: string }) =>
    Effect.suspend(() => {
      read.push(input);
      return away
        ? offline
        : Effect.succeed({ mime: "image/png", data: new Uint8Array([1, 2, 3]) });
    });
  return {
    sent,
    added,
    // The references asked of pico/images/read, which answers three bytes as a PNG, or fails Offline while away.
    read,
    interrupted,
    takenBack,
    calls,
    // Answers the next pico/rewind-ui/take-back with this; it answers TakenBack when none is queued.
    answerTakeBackNext: (answer: TakeBackAnswer) =>
      Effect.sync(() => void takeBackAnswers.push(answer)),
    // The sessions asked about by pico/loop/model, which the window asks to find out whether pico is away.
    asked,
    // Makes every call to pico/loop/interrupt and pico/loop/model fail Offline, or answer again.
    setAway: (value: boolean) => Effect.sync(() => void (away = value)),
    // Holds back the answer to the next pico/loop/model until the effect it gives runs.
    holdModelNext: Effect.map(Deferred.make<void>(), (hold) => {
      modelHolds.push(hold);
      return Deferred.succeed(hold, undefined);
    }),
    // Makes pico/loop/model fail with the answer, or answer again when it is null.
    refuseModel: (failure: DaemonFailed | null) => Effect.sync(() => void (refusing = failure)),
    // Holds back the answer to the next interrupt until the effect it gives runs.
    holdInterruptNext: Effect.map(Deferred.make<void>(), (hold) => {
      interruptHolds.push(hold);
      return Deferred.succeed(hold, undefined);
    }),
    answerInterruptNext: (answer: InterruptAnswer) =>
      Effect.sync(() => void interruptAnswers.push(answer)),
    answerNext: (answer: SendAnswer) => Effect.sync(() => void answers.push(answer)),
    // Holds back the answer to the next send until the effect it gives runs.
    holdSendNext: Effect.map(Deferred.make<void>(), (hold) => {
      sendHolds.push(hold);
      return Deferred.succeed(hold, undefined);
    }),
    // Holds back the answer to the next add until the effect it gives runs.
    holdAddNext: Effect.map(Deferred.make<void>(), (hold) => {
      holds.push(hold);
      return Deferred.succeed(hold, undefined);
    }),
    endSessionAt: (seq: number) => Effect.sync(() => void (newest = seq)),
    failAddNext: (failure: DaemonFailed) => Effect.sync(() => void failures.push(failure)),
    call: ((action: { readonly name: string }, input: SendInput & AddInput) => {
      calls.push(action.name);
      return action.name === "pico/rewind-ui/take-back"
        ? takeBack(input as never)
        : action.name === "pico/transcript/read"
          ? entriesBefore(input as never)
          : action.name === "pico/loop/send"
            ? send(input)
            : action.name === "pico/loop/interrupt"
              ? interrupt(input)
              : action.name === "pico/loop/model"
                ? model(input)
                : action.name === "pico/images/add"
                  ? add(input)
                  : action.name === "pico/images/read"
                    ? readImage(input as never)
                    : Effect.die(`the double answers no ${action.name}`);
    }) as never,
  };
};

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Lets the window's fibers run, and the test clock move 5 ms, until check holds, or a thousand times.
export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

export const click = (element: DomElement, selector: string) => {
  const button = element.querySelector(selector);
  if (button === null) throw new Error(`nothing matches ${selector}`);
  (button as unknown as { click: () => void }).click();
};

export const messageField = (element: DomElement) =>
  element.querySelector("[data-message-field]") as DomElement | null;

// The text the field shows, as the field's value would hold it.
export const fieldText = (field: object | null) => {
  if (field === null) throw new Error("no message field");
  return [...(field as DomElement).querySelectorAll("p")]
    .map((line) => line.textContent)
    .join("\n");
};

// A browser tells an editor of a change to its elements before the page's next task. happy-dom delivers
// the change in a microtask, which a test that goes on synchronously would outrun, so each observer of the
// window can be made to deliver at once.
const observers = new Set<{ readonly deliver: () => void }>();
const Observer = dom.MutationObserver;
if (Observer !== undefined) {
  class DeliveringObserver extends Observer {
    readonly deliver = () => {
      const records = this.takeRecords();
      if (records.length > 0) this.#callback(records, this);
    };
    readonly #callback: ConstructorParameters<typeof Observer>[0];
    constructor(callback: ConstructorParameters<typeof Observer>[0]) {
      super(callback);
      this.#callback = callback;
    }
    override observe(...args: Parameters<typeof Observer.prototype.observe>) {
      observers.add(this);
      super.observe(...args);
    }
    override disconnect() {
      observers.delete(this);
      super.disconnect();
    }
  }
  Reflect.set(dom, "MutationObserver", DeliveringObserver);
}

const settleTyping = (field: object) => {
  for (const observer of observers) observer.deliver();
  const last = (field as DomElement).lastElementChild?.lastChild;
  if (dom.document.activeElement === field && last != null)
    dom.getSelection().collapse(last, last.textContent?.length ?? 0);
};

// Types like a browser edits the field: it changes the field's elements, which the editor reads from them.
export const typeInto = (field: object, text: string) => {
  (field as DomElement).replaceChildren(
    ...text.split("\n").map((line) => {
      const element = dom.document.createElement("p");
      element.append(line === "" ? dom.document.createElement("br") : line);
      return element;
    }),
  );
  settleTyping(field);
};

// Types text at the end of the last line and leaves the elements before it, such as a chip, as they are.
export const typeAfter = (field: object, text: string) => {
  (field as DomElement).lastElementChild?.append(text);
  settleTyping(field);
};

// Presses a key in the field, and answers whether the page cancelled the browser's own handling of it.
export const pressKey = (
  field: DomElement,
  key: string,
  details: ConstructorParameters<typeof dom.KeyboardEvent>[1] = {},
) => {
  const event = new dom.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...details,
  });
  field.dispatchEvent(event);
  return event.defaultPrevented;
};

// Presses Enter in the field with the given details, and answers whether the page cancelled the
// browser's own handling, which would insert a new line.
export const pressEnter = (
  field: DomElement,
  details: {
    readonly shiftKey?: boolean;
    readonly isComposing?: boolean;
    readonly keyCode?: number;
    readonly repeat?: boolean;
  },
) => {
  const event = new dom.KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...details,
  });
  field.dispatchEvent(event);
  return event.defaultPrevented;
};
