import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { expect } from "@effect/vitest";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import type { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";
import { daemonDouble, openWindow } from "./composer.ts";
// A popup of a test plugin for the message field: it opens on the @word before the caret, and answers
// each range with the rows a test gives, after the time the test gives.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ComposerUi, PopupHandler, type Opened, type Row } from "@usepico/composer-ui/api";
import { writeMention } from "@usepico/mentions/api";
import { UiPlugin } from "@usepico/ui/client";

export const wordsAt = ({ text, caret }: { readonly text: string; readonly caret: number }) => {
  const found = /@[^\s@]*$/u.exec(text.slice(0, caret));
  return found === null
    ? null
    : {
        from: found.index,
        to: caret,
        query: found[0].slice(1),
        next: text.slice(caret, caret + 1),
      };
};

export const choice = (label: string, group?: string): Row => ({
  id: label,
  label,
  text: `${marker(label)} `,
  ...(group === undefined ? {} : { group }),
});

export interface Answer {
  readonly rows: ReadonlyArray<Row>;
  readonly after?: Duration.Input;
  // A second list that replaces the first this long after it.
  readonly later?: { readonly rows: ReadonlyArray<Row>; readonly after: Duration.Input };
}

// `answerOf` decides the answer to each range; `asked` records the ranges the composer asked about.
export const wordsPopup = (
  name: string,
  answerOf: (opened: Opened) => Answer | "never",
  options: { readonly open?: typeof wordsAt } = {},
) => {
  const type = `${name}/popup`;
  const asked: Array<Opened> = [];
  const askedOf: Array<SessionId> = [];
  const plugin = UiPlugin.define(UiPlugin.api(name, { features: [PopupHandler(type)] }), {
    features: PopupHandler(type).toLayer({
      open: options.open ?? wordsAt,
      rows: (opened, session) => {
        asked.push(opened);
        askedOf.push(session);
        const answer = answerOf(opened);
        if (answer === "never") return Stream.never;
        const first = Stream.fromEffect(
          Effect.as(
            answer.after === undefined ? Effect.void : Effect.sleep(answer.after),
            answer.rows,
          ),
        );
        const { later } = answer;
        return later === undefined
          ? first
          : Stream.concat(
              first,
              Stream.fromEffect(Effect.as(Effect.sleep(later.after), later.rows)),
            );
      },
    }),
    hooks: [ComposerUi.hooks.popups.on("extend", (all) => [...all, { type: type as never }])],
  });
  return { plugin, asked, askedOf };
};

export const a = sessionId(1);
export const dom = globalThis as unknown as Window;

export const window = (...popups: ReadonlyArray<UiPlugin.Defined>) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const context = yield* Layer.build(memoryDrafts());
    const drafts = Context.get(context, Drafts);
    const open = yield* openWindow(daemon, undefined, Layer.succeed(Drafts, drafts), popups);
    // The popups of a window reach a field in a task of their own.
    const ready = Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
    return {
      daemon,
      drafts,
      ...open,
      show: (session: SessionId) => Effect.tap(open.show(session), () => ready),
    };
  });

export const listbox = () => document.querySelector('[role="listbox"]:not([hidden])');
export const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
export const chips = (element: DomElement) => [...element.querySelectorAll("[data-mention]")];
// Waits for the number of chips, and fails when it never comes, which `settled` does not.
export const chipsAre = (element: DomElement, count: number) =>
  settled(() => chips(element).length === count).pipe(
    Effect.andThen(() => Effect.sync(() => expect(chips(element)).toHaveLength(count))),
  );
export const undone = (field: DomElement) =>
  field.dispatchEvent(
    new dom.InputEvent("beforeinput", {
      inputType: "historyUndo",
      bubbles: true,
      cancelable: true,
    }),
  );
export const focus = (field: object) => (field as { focus: () => void }).focus();
export const marker = (label: string) =>
  writeMention({ label, type: "acme/words/word", id: label });

export const rows = (...labels: ReadonlyArray<string>) => ({
  rows: labels.map((label) => choice(label)),
});
