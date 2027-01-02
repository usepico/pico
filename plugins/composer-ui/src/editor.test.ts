// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import {
  fieldText,
  pressEnter,
  pressKey,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import type { Node as DomNode, Window } from "happy-dom";
import { daemonDouble, openWindow, paste } from "../test/composer.ts";

const a = sessionId(1);
const b = sessionId(2);

const dom = globalThis as unknown as Window;
const idle = settled(() => false);
// prosemirror-history starts a new undo step when the previous one is older than 500 ms by the date; the
// base is later than any real date the typing before it is stamped with.
let clock = 4_000_000_000_000;
const pause = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock += ms;
  vi.setSystemTime(clock);
};

// A window whose Drafts stores a change only once the test lets one through, so that it shows older texts
// while newer ones are typed.
const gatedWindow = Effect.gen(function* () {
  const gate = yield* Queue.unbounded<void>();
  const daemon = yield* daemonDouble;
  const context = yield* Layer.build(memoryDrafts());
  const drafts = Context.get(context, Drafts);
  const slow = {
    ...drafts,
    update: (...args: Parameters<typeof drafts.update>) =>
      Effect.andThen(Queue.take(gate), drafts.update(...args)),
  };
  const open = yield* openWindow(daemon, undefined, Layer.succeed(Drafts, slow));
  return { drafts, ...open, let: Queue.offer(gate, undefined) };
});

const window = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  const context = yield* Layer.build(memoryDrafts());
  const drafts = Context.get(context, Drafts);
  return {
    daemon,
    drafts,
    ...(yield* openWindow(daemon, undefined, Layer.succeed(Drafts, drafts))),
  };
});

const undone = (field: Parameters<typeof pressKey>[0]) =>
  field.dispatchEvent(
    new dom.InputEvent("beforeinput", {
      inputType: "historyUndo",
      bubbles: true,
      cancelable: true,
    }),
  );

describe("the message field", () => {
  afterEach(() => vi.useRealTimers());

  it.effect(
    "is a multiline text box named Message that shows its placeholder while it is empty",
    () =>
      Effect.gen(function* () {
        const { show } = yield* window;
        const { field } = yield* show(a);
        expect(
          ["role", "aria-multiline", "aria-label", "aria-placeholder", "contenteditable"].map(
            (name) => field.getAttribute(name),
          ),
        ).toStrictEqual(["textbox", "true", "Message", "Message pico", "plaintext-only"]);
        expect(field.hasAttribute("data-empty")).toBe(true);
        typeInto(field, "x");
        yield* idle;
        expect(field.hasAttribute("data-empty")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("sends the text as typed, character for character, and no formatting", () =>
    Effect.gen(function* () {
      const { show, daemon } = yield* window;
      const { field } = yield* show(a);
      const text = "  lead\ttab\n\n**bold** # x <b>hi</b> \u{1F600} /Users/me/x\u00a0nbsp  ";
      typeInto(field, text);
      yield* idle;
      expect(fieldText(field)).toBe(text);
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length === 1);
      expect(daemon.sent.map((sent) => sent.text)).toStrictEqual([text]);
    }).pipe(Effect.scoped),
  );

  it.effect("breaks the line on Shift+Enter, also with Mod, and sends on Enter with Mod held", () =>
    Effect.gen(function* () {
      const { show, daemon } = yield* window;
      const { field } = yield* show(a);
      typeInto(field, "a");
      yield* idle;
      expect(pressKey(field, "Enter", { shiftKey: true })).toBe(true);
      yield* idle;
      expect(fieldText(field)).toBe("a\n");
      typeInto(field, "a\nb");
      yield* idle;
      expect(pressKey(field, "Enter", { ctrlKey: true })).toBe(true);
      yield* settled(() => daemon.sent.length === 1);
      expect(daemon.sent.map((sent) => sent.text)).toStrictEqual(["a\nb"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps typing that the draft has not shown yet when the draft shows an older text",
    () =>
      Effect.gen(function* () {
        const { show, drafts, let: letOne } = yield* gatedWindow;
        const { field } = yield* show(a);
        typeInto(field, "a");
        typeInto(field, "ab");
        typeInto(field, "abc");
        yield* idle;
        yield* letOne;
        yield* idle;
        expect(fieldText(field)).toBe("abc");
        yield* letOne;
        yield* letOne;
        yield* idle;
        expect([fieldText(field), (yield* drafts.of(a)).text]).toStrictEqual(["abc", "abc"]);
        undone(field);
        yield* idle;
        expect(fieldText(field)).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends once and shows an empty field when the last letter and Enter come before a render",
    () =>
      Effect.gen(function* () {
        const { show, daemon } = yield* window;
        const { field } = yield* show(a);
        typeInto(field, "hello");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        yield* idle;
        expect(fieldText(field)).toBe("");
        pressEnter(field, {});
        yield* idle;
        expect(daemon.sent.map((sent) => sent.text)).toStrictEqual(["hello"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a text from another view written right after the editor's own, and every later one",
    () =>
      Effect.gen(function* () {
        const { show, drafts, let: letOne } = yield* gatedWindow;
        const { field } = yield* show(a);
        typeInto(field, "abc");
        yield* idle;
        yield* letOne;
        yield* drafts.update(a, (draft) => ({ ...draft, text: "elsewhere 1" }));
        yield* settled(() => fieldText(field) === "elsewhere 1");
        yield* drafts.update(a, (draft) => ({ ...draft, text: "elsewhere 2" }));
        yield* settled(() => fieldText(field) === "elsewhere 2");
      }).pipe(Effect.scoped),
  );

  it.effect("writes the draft in the task of the key, with nothing awaited between", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const { field } = yield* show(a);
      typeInto(field, "hello");
      expect((yield* drafts.of(a)).text).toBe("hello");
      typeInto(field, "hello w");
      expect((yield* drafts.of(a)).text).toBe("hello w");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "writes the text typed in a session to that session's draft when the session changes",
    () =>
      Effect.gen(function* () {
        const { show, drafts } = yield* window;
        const { field, switchTo } = yield* show(a);
        yield* idle;
        switchTo(b);
        typeInto(field, "for a");
        yield* idle;
        expect([(yield* drafts.of(a)).text, (yield* drafts.of(b)).text]).toStrictEqual([
          "for a",
          "",
        ]);
        expect(fieldText(field)).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps two composers of one session in agreement when they type in turn", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const first = yield* show(a);
      const second = yield* show(a);
      typeInto(first.field, "one");
      yield* settled(() => fieldText(second.field) === "one");
      typeInto(second.field, "one two");
      yield* settled(() => fieldText(first.field) === "one two");
      typeInto(first.field, "one two three");
      typeInto(second.field, "one two three four");
      yield* idle;
      yield* settled(() => fieldText(first.field) === fieldText(second.field));
      expect(fieldText(first.field)).toBe((yield* drafts.of(a)).text);
    }).pipe(Effect.scoped),
  );

  it.effect("shows a text that another view of the session types", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const { field } = yield* show(a);
      typeInto(field, "abc");
      yield* idle;
      yield* drafts.update(a, (draft) => ({ ...draft, text: "abc from elsewhere" }));
      yield* settled(() => fieldText(field) === "abc from elsewhere");
      expect(fieldText(field)).toBe("abc from elsewhere");
      typeInto(field, "abc from elsewhere!");
      yield* idle;
      expect((yield* drafts.of(a)).text).toBe("abc from elsewhere!");
    }).pipe(Effect.scoped),
  );

  it.effect("holds a text from elsewhere until the composition ends, and shows it then", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const { field } = yield* show(a);
      field.dispatchEvent(new dom.CompositionEvent("compositionstart", { bubbles: true }));
      yield* drafts.update(a, (draft) => ({ ...draft, text: "from elsewhere" }));
      yield* idle;
      expect(fieldText(field)).toBe("");
      field.dispatchEvent(new dom.CompositionEvent("compositionend", { bubbles: true }));
      yield* TestClock.adjust("100 millis");
      yield* settled(() => fieldText(field) === "from elsewhere");
      expect(fieldText(field)).toBe("from elsewhere");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the text composed while another view wrote", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const { field } = yield* show(a);
      field.dispatchEvent(new dom.CompositionEvent("compositionstart", { bubbles: true }));
      yield* drafts.update(a, (draft) => ({ ...draft, text: "from elsewhere" }));
      yield* idle;
      typeInto(field, "ni");
      field.dispatchEvent(new dom.CompositionEvent("compositionend", { bubbles: true }));
      yield* TestClock.adjust("100 millis");
      yield* idle;
      expect([fieldText(field), (yield* drafts.of(a)).text]).toStrictEqual(["ni", "ni"]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves Mod+B, Mod+I and Escape to the page, which a textarea does", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const { field } = yield* show(a);
      typeInto(field, "a");
      yield* idle;
      expect([
        pressKey(field, "b", { ctrlKey: true, keyCode: 66 }),
        pressKey(field, "b", { metaKey: true, keyCode: 66 }),
        pressKey(field, "i", { ctrlKey: true, keyCode: 73 }),
        pressKey(field, "i", { metaKey: true, keyCode: 73 }),
        pressKey(field, "Escape", { keyCode: 27 }),
      ]).toStrictEqual([false, false, false, false, false]);
    }).pipe(Effect.scoped),
  );

  for (const [system, mod, redoWithY] of [
    ["Linux x86_64", { ctrlKey: true }, true],
    ["MacIntel", { metaKey: true }, false],
    ["iPhone", { metaKey: true }, false],
    ["iPad", { metaKey: true }, false],
  ] as const)
    it.effect(
      `undoes with Mod+Z, redoes with Mod+Shift+Z, and ${redoWithY ? "also redoes" : "leaves to the page"} Mod+Y on ${system}`,
      () =>
        Effect.gen(function* () {
          const { show } = yield* window;
          const { field } = yield* show(a);
          const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
          Object.defineProperty(navigator, "platform", { value: system, configurable: true });
          try {
            typeInto(field, "one");
            pause(600);
            typeInto(field, "one two");
            yield* idle;
            expect(pressKey(field, "z", mod)).toBe(true);
            yield* idle;
            expect(fieldText(field)).toBe("one");
            expect(pressKey(field, "z", { ...mod, shiftKey: true })).toBe(true);
            yield* idle;
            expect(fieldText(field)).toBe("one two");
            expect(pressKey(field, "z", mod)).toBe(true);
            yield* idle;
            expect(pressKey(field, "y", mod)).toBe(redoWithY);
            yield* idle;
            expect(fieldText(field)).toBe(redoWithY ? "one two" : "one");
          } finally {
            if (platform === undefined) Reflect.deleteProperty(navigator, "platform");
            else Object.defineProperty(navigator, "platform", platform);
          }
        }).pipe(Effect.scoped),
    );

  // What a textarea does with each key that deletes, in the lines "alpha", "beta" and "gamma" (or a blank line
  // between the first and the last), as offsets into the text: [anchor, focus], the key and its modifiers, the
  // text after it.
  const text = "alpha\nbeta\ngamma";
  const blank = "alpha\n\ngamma";
  const plain = { key: "Backspace" };
  const forward = { key: "Delete" };
  const deletions: ReadonlyArray<
    readonly [string, string, readonly [number, number], Record<string, unknown>, string]
  > = [
    [
      "Backspace at the start of a line joins it to the line before",
      text,
      [6, 6],
      plain,
      "alphabeta\ngamma",
    ],
    ["Shift+Backspace likewise", text, [6, 6], { ...plain, shiftKey: true }, "alphabeta\ngamma"],
    ["Alt+Backspace likewise", text, [6, 6], { ...plain, altKey: true }, "alphabeta\ngamma"],
    ["Cmd+Backspace likewise", text, [6, 6], { ...plain, metaKey: true }, "alphabeta\ngamma"],
    ["Backspace on a blank line takes the line away", blank, [6, 6], plain, "alpha\ngamma"],
    [
      "Delete at the end of a line joins the line after it",
      text,
      [10, 10],
      forward,
      "alpha\nbetagamma",
    ],
    ["Alt+Delete likewise", text, [10, 10], { ...forward, altKey: true }, "alpha\nbetagamma"],
    ["Delete on a blank line takes the line away", blank, [6, 6], forward, "alpha\ngamma"],
    ["Cmd+Delete deletes nothing", text, [10, 10], { ...forward, metaKey: true }, text],
    ["Shift+Delete deletes nothing", text, [10, 10], { ...forward, shiftKey: true }, text],
    ["Backspace at the start of the text deletes nothing", text, [0, 0], plain, text],
    ["Delete at the end of the text deletes nothing", text, [16, 16], forward, text],
    [
      "Shift+Backspace deletes a selection across lines",
      text,
      [3, 8],
      { ...plain, shiftKey: true },
      "alpta\ngamma",
    ],
    ["Alt+Backspace deletes it", text, [8, 3], { ...plain, altKey: true }, "alpta\ngamma"],
    ["Cmd+Backspace deletes it", text, [3, 8], { ...plain, metaKey: true }, "alpta\ngamma"],
    ["Alt+Delete deletes it", text, [3, 8], { ...forward, altKey: true }, "alpta\ngamma"],
  ];

  const select = (
    field: Parameters<typeof pressKey>[0],
    [anchor, focus]: readonly [number, number],
  ) => {
    const lines = [...field.querySelectorAll("p")];
    const point = (offset: number): [DomNode, number] => {
      let rest = offset;
      for (const line of lines) {
        const length = line.textContent?.length ?? 0;
        if (rest <= length) return [line.firstChild ?? line, rest];
        rest -= length + 1;
      }
      throw new Error(`no offset ${offset}`);
    };
    (field as unknown as HTMLElement).focus();
    const [anchorNode, anchorOffset] = point(anchor);
    const [focusNode, focusOffset] = point(focus);
    dom.getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    document.dispatchEvent(new dom.Event("selectionchange") as never);
  };

  it.effect("deletes at the edge of a line and across lines as a textarea does", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const { field } = yield* show(a);
      const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
      try {
        for (const [name, before, range, key, after] of deletions) {
          typeInto(field, before);
          yield* idle;
          select(field, range);
          pressKey(field, key.key as string, key);
          yield* idle;
          expect([name, fieldText(field)]).toStrictEqual([name, after]);
        }
      } finally {
        if (platform === undefined) Reflect.deleteProperty(navigator, "platform");
        else Object.defineProperty(navigator, "platform", platform);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("deletes backward with Ctrl+H and forward with Ctrl+D on a Mac only", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const { field } = yield* show(a);
      const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
      try {
        for (const [system, joined] of [
          ["MacIntel", true],
          ["iPhone", true],
          ["Linux x86_64", false],
        ] as const) {
          Object.defineProperty(navigator, "platform", { value: system, configurable: true });
          typeInto(field, text);
          yield* idle;
          select(field, [6, 6]);
          pressKey(field, "h", { ctrlKey: true });
          yield* idle;
          expect(fieldText(field)).toBe(joined ? "alphabeta\ngamma" : text);
          typeInto(field, text);
          yield* idle;
          select(field, [10, 10]);
          pressKey(field, "d", { ctrlKey: true });
          yield* idle;
          expect(fieldText(field)).toBe(joined ? "alpha\nbetagamma" : text);
        }
      } finally {
        if (platform === undefined) Reflect.deleteProperty(navigator, "platform");
        else Object.defineProperty(navigator, "platform", platform);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("deletes a selection across lines with Backspace and Delete", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const { field } = yield* show(a);
      for (const key of ["Backspace", "Delete"]) {
        typeInto(field, "one\ntwo\nthree");
        yield* idle;
        (field as unknown as HTMLElement).focus();
        dom.getSelection()?.selectAllChildren(field);
        document.dispatchEvent(new dom.Event("selectionchange") as never);
        expect(pressKey(field, key, {})).toBe(true);
        yield* idle;
        expect(fieldText(field)).toBe("");
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does the undo and redo the platform asks for, and applies no formatting it asks for",
    () =>
      Effect.gen(function* () {
        const { show } = yield* window;
        const { field } = yield* show(a);
        const input = (inputType: string) => {
          const event = new dom.InputEvent("beforeinput", {
            inputType,
            bubbles: true,
            cancelable: true,
          });
          field.dispatchEvent(event);
          return event.defaultPrevented;
        };
        typeInto(field, "one");
        pause(600);
        typeInto(field, "one two");
        yield* idle;
        expect(input("historyUndo")).toBe(true);
        yield* idle;
        expect(fieldText(field)).toBe("one");
        expect(input("historyRedo")).toBe(true);
        yield* idle;
        expect(fieldText(field)).toBe("one two");
        expect([input("formatBold"), input("formatItalic"), input("insertText")]).toStrictEqual([
          true,
          true,
          false,
        ]);
        expect(fieldText(field)).toBe("one two");
      }).pipe(Effect.scoped),
  );

  it.effect("has nothing to undo after a send, and after another session shows", () =>
    Effect.gen(function* () {
      const { show, daemon, drafts } = yield* window;
      const { field, switchTo } = yield* show(a);
      typeInto(field, "sent text");
      yield* idle;
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length === 1 && fieldText(field) === "");
      undone(field);
      yield* idle;
      expect(fieldText(field)).toBe("");

      yield* drafts.update(b, (draft) => ({ ...draft, text: "same" }));
      typeInto(field, "same");
      yield* idle;
      switchTo(b);
      yield* idle;
      expect(fieldText(field)).toBe("same");
      undone(field);
      yield* idle;
      expect(fieldText(field)).toBe("same");
      expect((yield* drafts.of(a)).text).toBe("same");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps its text and undo when its draft moves to another id", () =>
    Effect.gen(function* () {
      const { show, drafts } = yield* window;
      const { field, switchTo } = yield* show(a);
      typeInto(field, "one");
      pause(600);
      typeInto(field, "one two");
      yield* idle;
      yield* drafts.move(a, b);
      switchTo(b);
      yield* idle;
      expect([fieldText(field), (yield* drafts.of(b)).text]).toStrictEqual(["one two", "one two"]);
      undone(field);
      yield* idle;
      expect(fieldText(field)).toBe("one");
    }).pipe(Effect.scoped),
  );

  it.effect("has nothing to undo after a send that failed, which keeps the message apart", () =>
    Effect.gen(function* () {
      const { show, daemon } = yield* window;
      yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
      const { field, element } = yield* show(a);
      typeInto(field, "will fail");
      yield* idle;
      pressEnter(field, {});
      yield* settled(() => element.querySelectorAll('[aria-label="Unsent message"]').length === 1);
      expect(fieldText(field)).toBe("");
      undone(field);
      yield* idle;
      expect(fieldText(field)).toBe("");
      expect(element.querySelectorAll('[aria-label="Unsent message"]')).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("inserts pasted text as plain text with its line breaks as \\n", () =>
    Effect.gen(function* () {
      const { show } = yield* window;
      const { element } = yield* show(a);
      expect(paste(element, [], "one\r\ntwo\rthree\nfour")).toBe("one\ntwo\nthree\nfour");
    }).pipe(Effect.scoped),
  );
});
