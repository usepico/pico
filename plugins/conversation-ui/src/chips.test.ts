// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { writeMention } from "@usepico/mentions/api";
import { sessionMention } from "@usepico/transcript/api";
import type { Element, Window } from "happy-dom";
import { daemonDouble, entry, reply, show } from "../test/conversation.ts";

const dom = globalThis as unknown as Window;
const harbor = writeMention({ label: "harbor", type: "acme/words/word", id: "harbor" });
const text = `see ${harbor}, then\n\u{1F600} done`;

const shown = Effect.gen(function* () {
  const double = yield* daemonDouble;
  yield* double.commit([
    entry(s1, "input", { from: "pico/server", text }, "01KDVDNAZ9GMVY4WD7SY5WV001"),
  ]);
  const { element } = yield* show(double, s1);
  const bubble = () => element.querySelector('[aria-label="User"] p');
  yield* settled(() => bubble()?.querySelector("[data-mention]") != null);
  return bubble();
});

it.effect(
  "draws each mention of the user's row as a chip named by its label, and keeps the other text, its line breaks and emoji as they are",
  () =>
    Effect.gen(function* () {
      const bubble = yield* shown;
      expect(bubble?.textContent).toBe("see @harbor, then\n\u{1F600} done");
      const chip = bubble?.querySelector("[data-mention]");
      expect([chip?.getAttribute("role"), chip?.getAttribute("aria-label")]).toStrictEqual([
        "img",
        "harbor",
      ]);
    }),
);

it.effect("names the chip of a file with brackets or a percent sign by the file's name", () =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    const names = ["[id].tsx", "100%.md"];
    const marked = [
      "[@%5Bid%5D.tsx](mention:acme/words/word?id=%5Bid%5D.tsx)",
      "[@100%25.md](mention:acme/words/word?id=100.md)",
    ];
    yield* double.commit([
      entry(
        s1,
        "input",
        { from: "pico/server", text: marked.join(" ") },
        "01KDVDNAZ9GMVY4WD7SY5WV002",
      ),
    ]);
    const { element } = yield* show(double, s1);
    const chips = () => [...element.querySelectorAll('[aria-label="User"] [data-mention]')];
    yield* settled(() => chips().length === 2);
    expect(chips().map((chip) => chip.getAttribute("aria-label"))).toStrictEqual(names);
    expect(chips().map((chip) => chip.textContent)).toStrictEqual(names.map((name) => `@${name}`));
  }),
);

it.effect(
  "gives the marker of a chip when a selection across it is copied, so that a paste gives the chip back",
  () =>
    Effect.gen(function* () {
      const bubble = yield* shown;
      const inner = bubble?.firstElementChild;
      const [before, after] = [inner?.firstChild, inner?.lastChild];
      if (before == null || after == null) throw new Error("no text");
      dom.getSelection().setBaseAndExtent(before, 2, after, 11);
      const copied: Array<[string, string]> = [];
      const event = new dom.Event("copy", { bubbles: true, cancelable: true });
      Object.assign(event, {
        clipboardData: { setData: (type: string, data: string) => copied.push([type, data]) },
      });
      inner?.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(copied).toStrictEqual([["text/plain", `e ${harbor}, then\n\u{1F600} d`]]);
    }),
);

const copyFrom = (target: Element | null | undefined) => {
  const copied: Array<[string, string]> = [];
  const event = new dom.Event("copy", { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: { setData: (type: string, data: string) => copied.push([type, data]) },
  });
  target?.dispatchEvent(event);
  return { copied, prevented: event.defaultPrevented };
};

const stored = `Look ${writeMention({ label: "[id].tsx", type: "acme/words/word", id: "[id].tsx" })} and ${writeMention({ label: "100%.md", type: "acme/words/word", id: "100.md" })} please`;

const sentThenReplied = (last: boolean) =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    yield* double.commit([
      entry(s1, "input", { from: "pico/server", text: "above" }, "01KDVDNAZ9GMVY4WD7SY5WV010"),
      entry(s1, "input", { from: "pico/server", text: stored }, "01KDVDNAZ9GMVY4WD7SY5WV011"),
      ...(last ? [] : [reply(1, [{ type: "text", text: "the reply" }])]),
    ]);
    const { element } = yield* show(double, s1);
    const bubbles = () => [...element.querySelectorAll('[aria-label="User"] p')];
    yield* settled(() => bubbles().at(-1)?.querySelectorAll("[data-mention]").length === 2);
    const bubble = bubbles().at(-1);
    const words = [...element.querySelectorAll("p, div, span")].filter(
      (one) => one.children.length === 0 && one.textContent === "the reply",
    )[0];
    if (bubble == null) throw new Error("no bubble");
    return { bubble, above: bubbles()[0], word: words?.firstChild };
  });

const blockAfter = (node: Element) => {
  let at: Element = node;
  while (at.nextElementSibling === null && at.parentElement !== null) at = at.parentElement;
  return at.nextElementSibling;
};

it.effect(
  "gives the marker of each chip when the message is selected as a triple-click does, to the start of the next block, with a reply after it",
  () =>
    Effect.gen(function* () {
      const { bubble } = yield* sentThenReplied(false);
      const first = bubble.firstElementChild?.firstChild;
      const next = blockAfter(bubble);
      if (first == null || next == null) throw new Error("no block after the message");
      dom.getSelection().setBaseAndExtent(first, 0, next, 0);
      expect(copyFrom(bubble.firstElementChild)).toStrictEqual({
        copied: [["text/plain", stored]],
        prevented: true,
      });
    }),
);

it.effect(
  "gives the marker of each chip when the message is selected as a triple-click does, to the start of the next block, as the last message",
  () =>
    Effect.gen(function* () {
      const { bubble } = yield* sentThenReplied(true);
      const first = bubble.firstElementChild?.firstChild;
      const next = blockAfter(bubble);
      if (first == null || next == null) throw new Error("no block after the message");
      dom.getSelection().setBaseAndExtent(first, 0, next, 0);
      expect(copyFrom(bubble.firstElementChild)).toStrictEqual({
        copied: [["text/plain", stored]],
        prevented: true,
      });
    }),
);

it.effect("gives the marker of each chip when the whole paragraph is selected from its edges", () =>
  Effect.gen(function* () {
    const { bubble } = yield* sentThenReplied(false);
    dom.getSelection().setBaseAndExtent(bubble, 0, bubble, bubble.childNodes.length);
    expect(copyFrom(bubble)).toStrictEqual({ copied: [["text/plain", stored]], prevented: true });
  }),
);

it.effect("leaves the blank space around the message out of its copy", () =>
  Effect.gen(function* () {
    const { bubble } = yield* sentThenReplied(false);
    const [before, after] = [
      dom.document.createTextNode(" \n"),
      dom.document.createTextNode("\n "),
    ];
    bubble.before(before);
    bubble.after(after);
    dom.getSelection().setBaseAndExtent(before, 0, after, 2);
    expect(copyFrom(bubble.firstElementChild)).toStrictEqual({
      copied: [["text/plain", stored]],
      prevented: true,
    });
  }),
);

it.effect("copies a selection that holds an image beside the message as the browser does", () =>
  Effect.gen(function* () {
    const { bubble } = yield* sentThenReplied(false);
    const first = bubble.firstElementChild?.firstChild;
    const picture = dom.document.createElement("img");
    bubble.after(picture);
    const parent = picture.parentNode;
    if (first == null || parent == null) throw new Error("no text");
    const at = [...parent.childNodes].indexOf(picture);
    dom.getSelection().setBaseAndExtent(first, 0, parent, at + 1);
    expect(copyFrom(bubble.firstElementChild).prevented).toBe(false);
    picture.remove();
    dom.getSelection().setBaseAndExtent(first, 0, bubble, bubble.childNodes.length);
    expect(copyFrom(bubble.firstElementChild).prevented).toBe(true);
  }),
);

it.effect(
  "copies a selection that goes on into the reply, or starts in text above, as the browser does",
  () =>
    Effect.gen(function* () {
      const { bubble, above, word } = yield* sentThenReplied(false);
      const first = bubble.firstElementChild?.firstChild;
      if (first == null || word == null || above?.firstChild == null) throw new Error("no text");
      dom.getSelection().setBaseAndExtent(first, 0, word, 3);
      expect(copyFrom(bubble.firstElementChild).prevented).toBe(false);
      dom.getSelection().setBaseAndExtent(above.firstChild, 1, bubble, bubble.childNodes.length);
      expect(copyFrom(bubble.firstElementChild).prevented).toBe(false);
    }),
);

it.effect("copies a selection that covers no chip as the browser does", () =>
  Effect.gen(function* () {
    const bubble = yield* shown;
    const inner = bubble?.firstElementChild;
    const before = inner?.firstChild;
    if (before == null) throw new Error("no text");
    dom.getSelection().setBaseAndExtent(before, 0, before, 3);
    const event = new dom.Event("copy", { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { setData: () => undefined } });
    inner?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }),
);

it.effect("leaves a marker in a reply as text", () =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    yield* double.commit([reply(1, [{ type: "text", text: `see ${harbor}` }])]);
    const { element } = yield* show(double, s1);
    yield* settled(() => element.textContent?.includes(harbor) === true);
    expect(element.querySelector("[data-mention]")).toBeNull();
  }),
);

const other = sessionId(2);
const sessionChip = writeMention({ label: "Fix login redirect", type: sessionMention, id: other });
const stranger = writeMention({ label: "harbor", type: "acme/words/word", id: "harbor" });
const typedSession = writeMention({ label: "word", type: "acme/words/word", id: other });
const badSession = writeMention({ label: "gone", type: sessionMention, id: "not-a-session" });

const shownChips = Effect.gen(function* () {
  const double = yield* daemonDouble;
  yield* double.commit([
    entry(
      s1,
      "input",
      {
        from: "pico/server",
        text: `as in ${sessionChip}, ${stranger}, ${typedSession} and ${badSession}`,
      },
      "01KDVDNAZ9GMVY4WD7SY5WV002",
    ),
  ]);
  const { element, opened } = yield* show(double, s1);
  const chips = () => [...element.querySelectorAll('[aria-label="User"] [data-mention]')];
  yield* settled(() => chips().length === 4);
  yield* settled(() => chips()[0]?.getAttribute("role") === "link");
  return { chips: chips(), opened };
});

it.effect(
  "makes the chip of a session mention a link that opens the conversation with reveal, and leaves the chips no plugin claims gray, inert and out of the tab order",
  () =>
    Effect.gen(function* () {
      dom.getSelection().removeAllRanges();
      const { chips, opened } = yield* shownChips;
      expect(
        chips.map((chip) => [
          chip.getAttribute("role"),
          chip.getAttribute("tabindex"),
          chip.getAttribute("aria-label"),
          chip.hasAttribute("data-marker"),
        ]),
      ).toStrictEqual([
        ["link", "0", "Fix login redirect", true],
        ["img", null, "harbor", true],
        ["img", null, "word", true],
        ["img", null, "gone", true],
      ]);
      for (const chip of chips)
        chip.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0 }));
      yield* settled(() => opened.length > 0);
      yield* settled(() => opened.length > 1);
      expect(opened).toStrictEqual([
        {
          feature: "pico/conversation-ui/conversation",
          props: { session: other },
          where: "reveal",
        },
      ]);
    }),
);

it.effect("opens the chip beside with Enter and Mod, and does not open from a selection", () =>
  Effect.gen(function* () {
    const { chips, opened } = yield* shownChips;
    const chip = chips[0];
    const text = chip?.firstChild;
    if (chip == null || text == null) throw new Error("no chip");
    dom.getSelection().setBaseAndExtent(text, 0, text, 3);
    chip.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
    yield* settled(() => opened.length > 0);
    expect(opened).toStrictEqual([]);
    dom.getSelection().removeAllRanges();
    chip.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    chip.dispatchEvent(
      new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true, ctrlKey: true }),
    );
    yield* settled(() => opened.length > 1);
    expect(opened.map(({ where }) => where)).toStrictEqual(["reveal", "beside"]);
  }),
);
