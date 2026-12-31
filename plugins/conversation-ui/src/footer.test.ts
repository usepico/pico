// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { click, settled } from "@usepico/composer-ui/testing";
import { ConversationUi, FooterView, RowView, rowTypes } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, entry, reply, rowsOf, said, show } from "../test/conversation.ts";
import { userClock } from "@usepico/conversation-ui/clock";

const dom = globalThis as unknown as { readonly navigator: object };

const withClipboard = (writeText: (text: string) => Promise<void>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Object.getOwnPropertyDescriptor(dom.navigator, "clipboard");
      Object.defineProperty(dom.navigator, "clipboard", {
        value: { writeText },
        configurable: true,
      });
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) Reflect.deleteProperty(dom.navigator, "clipboard");
        else Object.defineProperty(dom.navigator, "clipboard", before);
      }),
  );

const footersOf = (element: DomElement) => [...element.querySelectorAll("[data-footer]")];

const itemsOf = (footer: DomElement) =>
  [...footer.children].map((item) =>
    item.querySelector('button[aria-label="Copy"]') !== null
      ? "copy"
      : item.tagName === "TIME"
        ? "time"
        : (item.getAttribute("data-item") ?? item.tagName),
  );

const shown = (element: DomElement) =>
  settled(
    () => footersOf(element).length > 0 && footersOf(element).every((f) => f.children.length > 1),
  );

// Lets the window's fibers run without moving the test clock.
const flush = Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));

// Lets the window's fibers run until the check holds, without moving the test clock.
const untilThat = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

const finished = (at: number) => entry(s1, "run-end", { _tag: "Done" }, null, at);

// A footer item of a plugin that shows what its view got.
const itemOf = (plugin: string, name = "gauge") => {
  const type = `${plugin}/${name}`;
  const View = FooterView(type);
  return UiPlugin.define(UiPlugin.api(plugin, { features: [View] }), {
    features: View.toLayer(
      Html.component({
        name: "Gauge",
        props: View.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        view: (h) =>
          h.span
            .attr("data-item", type)
            .attr("data-last", String(h.props.last))
            .children(`${h.props.session} ${h.props.seq} ${h.props.at} ${h.props.text}`),
      }),
    ),
    hooks: [
      ConversationUi.hooks.footer.on("extend", (items) => [
        ...items,
        { type: ActionName.make(type) },
      ]),
    ],
  });
};

describe("the footer under an assistant text", () => {
  it.effect(
    "shows a footer with Copy and the time under each text of a run, with its own time, and none under a reply of tool calls only",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("fix it", 1_000),
          reply(2_000, [{ type: "text", text: "Looking" }]),
          reply(3_000, [{ type: "call", id: "a", name: "bash", input: {} }]),
          entry(s1, "tool-result", { call: "a", failed: false, text: "ok" }, null, 3_500),
          reply(4_000, [
            { type: "text", text: "Almost" },
            { type: "call", id: "b", name: "bash", input: {} },
          ]),
          entry(s1, "tool-result", { call: "b", failed: false, text: "ok" }, null, 4_500),
          reply(60_000, [{ type: "text", text: "Done" }]),
          finished(60_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        const footers = footersOf(element);
        expect(footers.map(itemsOf)).toStrictEqual([
          ["copy", "time"],
          ["copy", "time"],
          ["copy", "time"],
        ]);
        expect(
          footers[0]?.querySelector('button[aria-label="Copy"] svg > use')?.getAttribute("href"),
        ).toBe("#pico-icon-copy");
        expect(
          footers.map((footer) => footer.querySelector("time")?.getAttribute("datetime")),
        ).toStrictEqual([
          "1970-01-01T00:00:02.000Z",
          "1970-01-01T00:00:04.000Z",
          "1970-01-01T00:01:00.000Z",
        ]);
        expect(footers.map((footer) => footer.getAttribute("data-footer"))).toStrictEqual([
          "earlier",
          "earlier",
          "last",
        ]);
        expect(
          element.querySelectorAll('[data-type="pico/conversation-ui/steps"] [data-footer]'),
        ).toHaveLength(0);
        expect(
          [...element.querySelectorAll("li")]
            .filter((row) => row.querySelector("[data-footer]") !== null)
            .map((row) => row.getAttribute("data-type")),
        ).toStrictEqual(Array(3).fill("pico/conversation-ui/assistant"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks no footer as the last while the run goes on, and keeps the rows above a new footer where they were",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("go", 1_000), reply(2_000, [{ type: "text", text: "One" }])]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        expect(footersOf(element).map((f) => f.getAttribute("data-footer"))).toStrictEqual([
          "earlier",
        ]);
        const before = rowsOf(element);
        yield* daemon.commit([reply(3_000, [{ type: "text", text: "Two" }])]);
        yield* settled(() => footersOf(element).length === 2);
        expect(rowsOf(element).slice(0, before.length)).toStrictEqual(before);
        yield* daemon.commit([finished(3_100)]);
        yield* settled(() => footersOf(element).at(-1)?.getAttribute("data-footer") === "last");
        expect(footersOf(element).map((f) => f.getAttribute("data-footer"))).toStrictEqual([
          "earlier",
          "last",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a footer as pending until the hook's list has arrived, so that it is never there without items and without the mark",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: "Hello" }]),
          finished(2_100),
        ]);
        const seen: Array<string> = [];
        const look = (element: DomElement) =>
          footersOf(element).forEach((footer) =>
            seen.push(
              `${footer.hasAttribute("data-pending") ? "pending" : "ready"} ${footer.children.length}`,
            ),
          );
        const { element } = yield* show(daemon, s1);
        yield* untilThat(() => {
          look(element);
          return seen.at(-1) === "ready 2";
        });
        expect(seen).not.toContain("ready 0");
        expect(seen.at(-1)).toBe("ready 2");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the exact Markdown source of the text on the clipboard, and confirms for a moment",
    () =>
      Effect.gen(function* () {
        const copied: Array<string> = [];
        yield* withClipboard((text) => Promise.resolve(void copied.push(text)));
        const source = "## 你好\n\n```ts\nconst a = `x`;\n```\n\n- **bold** item\n";
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: source }]),
          finished(2_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        const status = () => element.querySelector('[role="status"]')?.textContent;
        expect(status()).toBe("");
        click(element, '[data-footer] button[aria-label="Copy"]');
        yield* untilThat(() => status() === "Copied");
        expect(copied).toStrictEqual([source]);
        expect(element.querySelector('[role="alert"]')).toBeNull();
        yield* TestClock.adjust("1400 millis");
        yield* flush;
        expect(status()).toBe("Copied");
        yield* TestClock.adjust("200 millis");
        yield* untilThat(() => status() === "");
        expect(status()).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears Copied while a second press waits for its write, then confirms for the full time from the second success",
    () =>
      Effect.gen(function* () {
        const releases: Array<() => void> = [];
        let writes = 0;
        yield* withClipboard(() => {
          writes += 1;
          return writes === 1
            ? Promise.resolve()
            : new Promise<void>((resolve) => void releases.push(resolve));
        });
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: "Hello" }]),
          finished(2_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        const status = () => element.querySelector('[role="status"]')?.textContent;
        click(element, '[data-footer] button[aria-label="Copy"]');
        yield* untilThat(() => status() === "Copied");
        yield* TestClock.adjust("1000 millis");
        click(element, '[data-footer] button[aria-label="Copy"]');
        yield* untilThat(() => releases.length === 1);
        expect(status()).toBe("");
        yield* TestClock.adjust("1000 millis");
        yield* flush;
        expect(status()).toBe("");
        releases[0]?.();
        yield* untilThat(() => status() === "Copied");
        yield* TestClock.adjust("1400 millis");
        yield* flush;
        expect(status()).toBe("Copied");
        yield* TestClock.adjust("200 millis");
        yield* untilThat(() => status() === "");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the answer of the latest press only, not an earlier press that settles late",
    () =>
      Effect.gen(function* () {
        const writes: Array<{ readonly resolve: () => void; readonly reject: () => void }> = [];
        yield* withClipboard(
          () =>
            new Promise<void>((resolve, reject) => {
              writes.push({ resolve, reject: () => reject(new Error("Document is not focused.")) });
            }),
        );
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: "Hello" }]),
          finished(2_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        click(element, '[data-footer] button[aria-label="Copy"]');
        yield* untilThat(() => writes.length === 1);
        click(element, '[data-footer] button[aria-label="Copy"]');
        yield* untilThat(() => writes.length === 2);
        writes[1]?.reject();
        yield* untilThat(() => element.querySelector('[role="alert"]') !== null);
        writes[0]?.resolve();
        yield* flush;
        expect(element.querySelector('[role="alert"]')?.textContent).toBe(
          "The text was not copied: Document is not focused.",
        );
        expect(element.querySelector('[role="status"]')?.textContent).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect("copies the text under which Copy was pressed, not another of the same reply", () =>
    Effect.gen(function* () {
      const copied: Array<string> = [];
      yield* withClipboard((text) => Promise.resolve(void copied.push(text)));
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("hi", 1_000),
        reply(2_000, [
          { type: "text", text: "first" },
          { type: "call", id: "a", name: "bash", input: {} },
          { type: "text", text: "second" },
        ]),
        finished(2_100),
      ]);
      const { element } = yield* show(daemon, s1);
      yield* settled(() => footersOf(element).length === 2);
      yield* shown(element);
      const [one, two] = [...element.querySelectorAll('[data-footer] button[aria-label="Copy"]')];
      (two as unknown as { click: () => void }).click();
      (one as unknown as { click: () => void }).click();
      yield* settled(() => copied.length === 2);
      expect(copied).toStrictEqual(["second", "first"]);
    }).pipe(Effect.scoped),
  );

  it.effect("says so in an alert instead of confirming when the clipboard refuses", () =>
    Effect.gen(function* () {
      yield* withClipboard(() => Promise.reject(new Error("Document is not focused.")));
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("hi", 1_000),
        reply(2_000, [{ type: "text", text: "Hello" }]),
        finished(2_100),
      ]);
      const { element } = yield* show(daemon, s1);
      yield* shown(element);
      click(element, '[data-footer] button[aria-label="Copy"]');
      yield* settled(() => element.querySelector('[role="alert"]') !== null);
      expect(element.querySelector('[role="alert"]')?.textContent).toBe(
        "The text was not copied: Document is not focused.",
      );
      expect(element.querySelector('[role="status"]')?.textContent).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "writes the time in the user's zone, with the full date and time in its label and data-full, and no tab stop of its own",
    () =>
      Effect.gen(function* () {
        const at = Date.UTC(2025, 2, 4, 20, 30);
        yield* TestClock.setTime(at + 60_000);
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", at - 5_000),
          reply(at, [{ type: "text", text: "Hello" }]),
          finished(at + 1),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* shown(element);
        const time = element.querySelector("time");
        expect(time?.textContent).toBe(userClock.when(at, at + 60_000));
        expect(time?.getAttribute("datetime")).toBe("2025-03-04T20:30:00.000Z");
        expect(time?.getAttribute("aria-label")).toBe(userClock.full(at));
        expect(time?.getAttribute("data-full")).toBe(userClock.full(at));
        expect(time?.hasAttribute("tabindex")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("turns `today` into `Yesterday` at midnight, in every footer at once", () =>
    Effect.gen(function* () {
      const noon = Date.UTC(2025, 2, 4, 12);
      const midnight = noon + userClock.untilNextDay(noon);
      const at = midnight - 90_000;
      yield* TestClock.setTime(midnight - 20_000);
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("hi", at - 5_000),
        reply(at, [
          { type: "text", text: "One" },
          { type: "call", id: "a", name: "bash", input: {} },
          { type: "text", text: "Two" },
        ]),
        finished(at + 1),
      ]);
      const { element } = yield* show(daemon, s1);
      yield* settled(() => element.querySelectorAll("time").length === 2);
      const labels = () => [...element.querySelectorAll("time")].map((time) => time.textContent);
      expect(labels().every((label) => !label?.startsWith("Yesterday"))).toBe(true);
      yield* TestClock.adjust(19_000);
      yield* flush;
      expect(labels().every((label) => !label?.startsWith("Yesterday"))).toBe(true);
      yield* TestClock.adjust(2_000);
      yield* settled(() => labels().every((label) => label?.startsWith("Yesterday") === true));
      expect(labels()).toStrictEqual(
        Array(2).fill(`Yesterday ${userClock.when(at, at).replace(/^Yesterday /, "")}`),
      );
    }).pipe(Effect.scoped),
  );
});

describe("the footer hook", () => {
  it.effect(
    "lets a plugin add an item after Time, which gets the session, the reply's seq, the text and the time",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const two = reply(2_000, [
          { type: "text", text: "one" },
          { type: "call", id: "a", name: "bash", input: {} },
          { type: "text", text: "two" },
        ]);
        yield* daemon.commit([said("hi", 1_000), two, finished(2_100)]);
        const { element } = yield* show(daemon, s1, [itemOf("acme/speech-ui", "read-aloud")]);
        yield* settled(() => element.querySelectorAll("[data-item]").length === 2);
        expect(footersOf(element).map(itemsOf)).toStrictEqual([
          ["copy", "time", "acme/speech-ui/read-aloud"],
          ["copy", "time", "acme/speech-ui/read-aloud"],
        ]);
        expect(
          [...element.querySelectorAll("[data-item]")].map((item) => item.textContent),
        ).toStrictEqual([`${s1} ${two.seq} 2000 one`, `${s1} ${two.seq} 2000 two`]);
        expect(
          [...element.querySelectorAll("[data-item]")].map((item) =>
            item.getAttribute("data-last"),
          ),
        ).toStrictEqual(["false", "true"]);
      }).pipe(Effect.scoped),
  );

  it.effect("lets a plugin hide Copy and put its own item first", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("hi", 1_000),
        reply(2_000, [{ type: "text", text: "Hello" }]),
        finished(2_100),
      ]);
      const arranger = UiPlugin.define(UiPlugin.api("acme/arranger-ui", {}), {
        hooks: [
          ConversationUi.hooks.footer.on("filter", (items) => [
            ...items.filter(({ type }) => type === "acme/speech-ui/gauge"),
            ...items.filter(
              ({ type }) => type !== "pico/conversation-ui/copy" && type !== "acme/speech-ui/gauge",
            ),
          ]),
        ],
      });
      const { element } = yield* show(daemon, s1, [itemOf("acme/speech-ui"), arranger]);
      yield* settled(() => itemsOf(footersOf(element)[0] ?? element).length === 2);
      yield* settled(() => element.querySelector("time") !== null);
      expect(footersOf(element).map(itemsOf)).toStrictEqual([["acme/speech-ui/gauge", "time"]]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "skips a handler that throws and one that adds an item of another plugin's type, with a warning that names the plugin, and keeps the rest",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: "Hello" }]),
          finished(2_100),
        ]);
        const thief = UiPlugin.define(UiPlugin.api("acme/thief-ui", {}), {
          hooks: [
            ConversationUi.hooks.footer.on("extend", (items) => [
              ...items,
              { type: ActionName.make("acme/speech-ui/gauge") },
            ]),
          ],
        });
        const crash = UiPlugin.define(UiPlugin.api("acme/crash-ui", {}), {
          hooks: [
            ConversationUi.hooks.footer.on("extend", () => {
              throw new Error("the handler crashed");
            }),
          ],
        });
        const { element } = yield* show(daemon, s1, [itemOf("acme/good-ui"), thief, crash]);
        yield* settled(() => element.querySelector("[data-item]") !== null);
        yield* settled(() => false);
        expect(footersOf(element).map(itemsOf)).toStrictEqual([
          ["copy", "time", "acme/good-ui/gauge"],
        ]);
        expect(
          warnings.some(
            (line) => line.includes("acme/thief-ui") && line.includes("acme/speech-ui/gauge"),
          ),
        ).toBe(true);
        expect(warnings.some((line) => line.includes("acme/crash-ui"))).toBe(true);
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect(
    "leaves the others standing when an item's view is missing or crashes, and takes no room with no item",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("hi", 1_000),
          reply(2_000, [{ type: "text", text: "Hello" }]),
          finished(2_100),
        ]);
        const unprovided = UiPlugin.define(UiPlugin.api("acme/ghost-ui", {}), {
          hooks: [
            ConversationUi.hooks.footer.on("extend", (items) => [
              ...items,
              { type: ActionName.make("acme/ghost-ui/gauge") },
            ]),
          ],
        });
        const { element } = yield* show(daemon, s1, [unprovided, itemOf("acme/good-ui")]);
        yield* settled(() => element.querySelector("[data-item]") !== null);
        expect(footersOf(element).map(itemsOf)).toStrictEqual([
          ["copy", "time", "SPAN", "acme/good-ui/gauge"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the footer under an assistant row whose view is missing", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("hi", 1_000),
        reply(2_000, [{ type: "text", text: "Hello" }]),
        finished(2_100),
      ]);
      const { element } = yield* show(daemon, s1, [], [RowView(rowTypes.assistant)]);
      yield* shown(element);
      expect(element.querySelector('[aria-label="Agent"]')).toBeNull();
      expect(footersOf(element).map(itemsOf)).toStrictEqual([["copy", "time"]]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "draws no footer under a row of another plugin's type whose data has a text and a time",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          entry(s1, "acme-note", { text: "note", at: 5, last: true }, null, 1_000),
        ]);
        const NoteView = RowView("acme/notes-ui/note");
        const notes = UiPlugin.define(UiPlugin.api("acme/notes-ui", { features: [NoteView] }), {
          features: NoteView.toLayer(
            Html.component({
              name: "Note",
              props: NoteView.props,
              model: Schema.Struct({}),
              message: Schema.Never,
            }).make({
              init: () => ({}),
              update: ($) => $.model,
              view: (h) => h.p("a note"),
            }),
          ),
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) =>
              rows.map((row) =>
                row.type === rowTypes.entry
                  ? {
                      ...row,
                      type: ActionName.make("acme/notes-ui/note"),
                      data: { text: "note", at: 5, last: true },
                    }
                  : row,
              ),
            ),
          ],
        });
        const { element } = yield* show(daemon, s1, [notes]);
        yield* settled(() => rowsOf(element).length === 1);
        yield* flush;
        expect(rowsOf(element)).toStrictEqual(["acme/notes-ui/note: a note"]);
        expect(footersOf(element)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});
