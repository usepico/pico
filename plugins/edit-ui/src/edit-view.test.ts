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
import { DiffView } from "@usepico/diff-ui/api";
import editUi from "@usepico/edit-ui/ui";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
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

// Stands in for pico/diff-ui, which draws the diff: shows the props the view hands it.
const diff = DiffView.toLayer(
  Html.component({
    name: "Diff",
    props: DiffView.props,
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => h.pre.attr("data-diff", "").children(JSON.stringify(h.props)),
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
    ).pipe(withLines);
    const context = yield* Layer.build(
      Layer.mergeAll(editUi.features, diff, content).pipe(Layer.provide(services)),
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

const drawn = (element: DomElement) => {
  const found = element.querySelector("[data-diff]");
  if (found === null) return undefined;
  const props = JSON.parse(found.textContent ?? "") as typeof DiffView.props.Type;
  return {
    ...props,
    hunks: props.hunks.map((hunk) => hunk.map(({ sign, line, text }) => `${sign}${line}|${text}`)),
  };
};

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
    "hands the diff the path, each stored row with its sign, number and text, and a hunk for each jump between hunks, in a capped box",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show(edit({ path: "/work/a.txt", tag: "ABCD", diff: twoHunks }));
        yield* later(() => drawn(element) !== undefined);
        expect(drawn(element)).toStrictEqual({
          path: "/work/a.txt",
          hunks: [
            [" 3|line 3\ttab | pipe", " 4|line 4", "-5|line 5", "+5|changed", " 6|line 6"],
            [" 38|line 38", "-39|line 39", "+39|x", "+40|y", " 40|line 40"],
          ],
          notes: [],
          height: "capped",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a deleted file as deleted and shows its removed rows, and shows a moved file by its new path",
    () =>
      Effect.gen(function* () {
        const { element, change } = yield* show(
          edit({ path: "/work/gone.txt", diff: "-1|gone1\n-2|gone2" }, "Deleted gone.txt."),
        );
        yield* later(() => drawn(element) !== undefined);
        expect(drawn(element)).toMatchObject({
          path: "/work/gone.txt",
          change: "deleted",
          hunks: [["-1|gone1", "-2|gone2"]],
        });
        change(edit({ path: "/work/new.txt", tag: "ABCD", diff: " 1|a\n-2|b\n+2|B" }));
        yield* later(() => drawn(element)?.path === "/work/new.txt");
        expect(drawn(element)?.change).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect("says what the tool said when the diff is empty", () =>
    Effect.gen(function* () {
      const { element } = yield* show(
        edit({ path: "/work/m.txt", tag: "ABCD", diff: "" }, "Moved to m.txt"),
      );
      yield* later(() => drawn(element) !== undefined);
      expect(drawn(element)).toMatchObject({ hunks: [], notes: ["Moved to m.txt"] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "hands over every row of a cut diff that reads as a row, leaves out a last piece that does not, and says the diff is cut",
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
            yield* later(() => drawn(element) !== undefined);
            expect(
              drawn(element)
                ?.hunks.flat()
                .map((row) => row.split("|")[0]),
            ).toStrictEqual(["-1", "-2", "-3"].slice(0, shown));
            expect(drawn(element)?.notes).toStrictEqual([
              "Diff cut: 30000 of 41234 characters shown",
            ]);
          }).pipe(Effect.scoped);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a line's tabs and bars and drops the carriage return of a CRLF file, and hands over a line of any length whole",
    () =>
      Effect.gen(function* () {
        const long = "x".repeat(5_000);
        const { element } = yield* show(
          edit({ path: "/a.txt", tag: "ABCD", diff: `-1|a|b\t|c\r\n+1|${long}\n 2|` }),
        );
        yield* later(() => drawn(element) !== undefined);
        expect(drawn(element)?.hunks.flat()).toStrictEqual(["-1|a|b\t|c", `+1|${long}`, " 2|"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a call to pico/conversation-ui's content when it failed, ran another action, still runs or has an output it cannot read",
    () =>
      Effect.gen(function* () {
        const good = edit({ path: "/a.txt", tag: "ABCD", diff: " 1|a" });
        const { element, change } = yield* show(good);
        const content = () => element.querySelector("[data-content]")?.textContent;
        yield* later(() => element.querySelector("[data-diff]") !== null);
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
          expect(element.querySelector("[data-diff]")).toBeNull();
          expect(content()).toBe(`edit ${props.result?.text}`);
          change(good);
          yield* later(() => content() === undefined);
          expect(element.querySelector("[data-diff]")).not.toBeNull();
        }
      }).pipe(Effect.scoped),
  );
});
