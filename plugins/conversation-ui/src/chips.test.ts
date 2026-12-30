// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { writeMention } from "@usepico/mentions/api";
import type { Window } from "happy-dom";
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
