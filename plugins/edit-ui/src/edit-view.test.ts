// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { ToolContent, ToolView, type ToolViewOf } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import editUi from "@usepico/edit-ui/ui";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";
import { editViewType } from "./api.ts";

const dom = globalThis as unknown as Window;

const View = ToolView(editViewType);

const Root = Html.component({
  name: "Root",
  props: View.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    View.render(h, { key: "view", props: h.props, fallback: () => h.p("Loading the Feature") }),
});

// Stands in for pico/conversation-ui's content, which the view hands the calls it cannot draw.
const content = ToolContent.toLayer(
  Html.component({
    name: "Content",
    props: ToolContent.props,
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => h.p.attr("data-content", "").children(`${h.props.name} ${h.props.result?.text}`),
  }),
);

type Props = typeof View.props.Type;

const edit = (output: Schema.Json, text = "done"): Props => ({
  session: s1,
  name: "edit",
  input: { input: "[a.txt#ABCD]\nPUT 5.=5:\n+changed" },
  result: { failed: false, text, action: "pico/files-tools/edit", output },
});

const show = (props: Props) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, {
        call: () => Effect.die("the view calls no action"),
        subscribe: () => Stream.die("the view follows no action"),
      }),
      noEntries,
      memoryDrafts(),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    );
    const context = yield* Layer.build(
      Layer.merge(editUi.features, content).pipe(Layer.provide(services)),
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, props, element as never, {
      head: false,
    }).pipe(
      Effect.provideContext(context as unknown as Context.Context<ToolViewOf<typeof editViewType>>),
    );
    return { element, change: (next: Props) => root.setProps(next) };
  });

const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll("[data-sign]")].map((row) => ({
    tag: row.tagName.toLowerCase(),
    sign: row.getAttribute("data-sign"),
    number: row.children[0]?.textContent,
    text: row.children[2]?.textContent,
  }));

const twoHunks = [
  " 3|line 3\ttab | pipe",
  " 4|line 4",
  "-5|line 5",
  "+5|changed",
  " 6|line 6",
  " 38|line 38",
  "-39|line 39",
  "+39|x",
  "+40|y",
  " 40|line 40",
].join("\n");

const later = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 2_000 }));

describe("the diff of an edit", () => {
  it.effect(
    "shows the path, then each stored row with its number, sign and text, whole, and marks the jump between hunks",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show(edit({ path: "/work/a.txt", tag: "ABCD", diff: twoHunks }));
        yield* later(() => element.querySelector("[data-sign]") !== null);
        expect(element.querySelector("p")?.textContent).toBe("/work/a.txt");
        expect(rowsOf(element)).toStrictEqual([
          { tag: "div", sign: " ", number: "3", text: "line 3\ttab | pipe" },
          { tag: "div", sign: " ", number: "4", text: "line 4" },
          { tag: "del", sign: "-", number: "5", text: "line 5" },
          { tag: "ins", sign: "+", number: "5", text: "changed" },
          { tag: "div", sign: " ", number: "6", text: "line 6" },
          { tag: "div", sign: " ", number: "38", text: "line 38" },
          { tag: "del", sign: "-", number: "39", text: "line 39" },
          { tag: "ins", sign: "+", number: "39", text: "x" },
          { tag: "ins", sign: "+", number: "40", text: "y" },
          { tag: "div", sign: " ", number: "40", text: "line 40" },
        ]);
        const region = element.querySelector('[role="region"]');
        expect(region?.getAttribute("aria-label")).toBe("Diff");
        expect(region?.getAttribute("tabindex")).toBe("0");
        const separators = [...element.querySelectorAll('[role="separator"]')];
        expect(separators).toHaveLength(1);
        expect(separators[0]?.nextElementSibling?.children[0]?.textContent).toBe("38");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the signs as text beside each row, so that a copy reads as a diff, and no sign on a context row",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show(edit({ path: "/a.txt", tag: "ABCD", diff: twoHunks }));
        yield* later(() => element.querySelector("[data-sign]") !== null);
        const signs = [...element.querySelectorAll("[data-sign]")].map(
          (row) => row.children[1]?.textContent,
        );
        expect(signs).toStrictEqual([" ", " ", "-", "+", " ", " ", "-", "+", "+", " "]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a deleted file's path with Deleted and shows its removed rows, and a moved file by its new path",
    () =>
      Effect.gen(function* () {
        const { element, change } = yield* show(
          edit({ path: "/work/gone.txt", diff: "-1|gone1\n-2|gone2" }, "Deleted gone.txt."),
        );
        yield* later(() => element.querySelector("[data-sign]") !== null);
        expect(element.querySelector("p")?.textContent).toBe("Deleted/work/gone.txt");
        expect(rowsOf(element).map(({ sign, number, text }) => [sign, number, text])).toStrictEqual(
          [
            ["-", "1", "gone1"],
            ["-", "2", "gone2"],
          ],
        );
        change(edit({ path: "/work/new.txt", tag: "ABCD", diff: " 1|a\n-2|b\n+2|B" }));
        yield* later(() => element.querySelector("p")?.textContent === "/work/new.txt");
        expect(element.querySelector("p")?.textContent).toBe("/work/new.txt");
      }).pipe(Effect.scoped),
  );

  it.effect("says what the tool said when the diff is empty, in place of an empty block", () =>
    Effect.gen(function* () {
      const { element } = yield* show(
        edit({ path: "/work/m.txt", tag: "ABCD", diff: "" }, "Moved to m.txt"),
      );
      yield* later(() => element.querySelectorAll("p").length === 2);
      expect([...element.querySelectorAll("p")].map((p) => p.textContent)).toStrictEqual([
        "/work/m.txt",
        "Moved to m.txt",
      ]);
      expect(element.querySelector('[role="region"]')).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows every row of a cut diff that reads as a row, leaves out a last piece that does not, and says the diff is cut",
    () =>
      Effect.gen(function* () {
        for (const [last, shown] of [
          ["-3|th", 3],
          ["-3|", 3],
          ["-3", 2],
          ["-", 2],
          ["", 2],
        ] as const) {
          yield* Effect.gen(function* () {
            const cut = `-1|one\n-2|two\n${last}\n[diff cut: 30000 of 41234 characters shown]`;
            const { element } = yield* show(edit({ path: "/work/big.txt", diff: cut }));
            yield* later(() => element.querySelector("[data-sign]") !== null);
            expect(rowsOf(element).map(({ number }) => number)).toStrictEqual(
              ["1", "2", "3"].slice(0, shown),
            );
            expect([...element.querySelectorAll("p")].at(-1)?.textContent).toBe(
              "Diff cut: 30000 of 41234 characters shown",
            );
          }).pipe(Effect.scoped);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a line's tabs and bars and drops the carriage return of a CRLF file, and shows a line of any length as one row",
    () =>
      Effect.gen(function* () {
        const long = "x".repeat(5_000);
        const { element } = yield* show(
          edit({
            path: "/a.txt",
            tag: "ABCD",
            diff: `-1|a|b\t|c\r\n+1|${long}\n 2|`,
          }),
        );
        yield* later(() => element.querySelector("[data-sign]") !== null);
        expect(rowsOf(element).map(({ text }) => text)).toStrictEqual(["a|b\t|c", long, ""]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a call to pico/conversation-ui's content when it failed, ran another action, still runs or has an output it cannot read",
    () =>
      Effect.gen(function* () {
        const good = edit({ path: "/a.txt", tag: "ABCD", diff: " 1|a" });
        const { element, change } = yield* show(good);
        const content = () => element.querySelector("[data-content]")?.textContent;
        yield* later(() => element.querySelector("[data-sign]") !== null);
        expect(content()).toBeUndefined();
        const cases: ReadonlyArray<readonly [string, Props]> = [
          [
            "failed",
            {
              ...good,
              result: {
                failed: true,
                text: "no",
                action: "pico/files-tools/edit",
                output: { path: "/a.txt", tag: "ABCD", diff: " 1|a" },
              },
            },
          ],
          ["running", { ...good, result: null }],
          [
            "another action",
            {
              ...good,
              result: {
                failed: false,
                text: "ok",
                action: "acme/files/edit",
                output: { path: "/a.txt", tag: "ABCD", diff: " 1|a" },
              },
            },
          ],
          [
            "no output",
            { ...good, result: { failed: false, text: "ok", action: "pico/files-tools/edit" } },
          ],
          ["no diff", edit({ path: "/a.txt", tag: "ABCD" })],
          ["a row without a number", edit({ path: "/a.txt", tag: "ABCD", diff: "+changed" })],
          ["a row without a sign", edit({ path: "/a.txt", tag: "ABCD", diff: "1|a" })],
        ];
        for (const [, props] of cases) {
          change(props);
          yield* later(() => content() !== undefined);
          expect(element.querySelector("[data-sign]")).toBeNull();
          expect(content()).toBe(`edit ${props.result?.text}`);
          change(good);
          yield* later(() => content() === undefined);
          expect(element.querySelector("[data-sign]")).not.toBeNull();
        }
      }).pipe(Effect.scoped),
  );
});
