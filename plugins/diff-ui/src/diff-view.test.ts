// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import diffUi from "@usepico/diff-ui/ui";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";
import { DiffView } from "./api.ts";

const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: DiffView.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    DiffView.render(h, { key: "view", props: h.props, fallback: () => h.p("Loading the Feature") }),
});

type Props = typeof DiffView.props.Type;

const show = (props: Props) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, {
        call: () => Effect.die("the view calls no action"),
        subscribe: () => Stream.die("the view follows no action"),
      }),
      noEntries,
      memoryCopies(),
      memoryDrafts(),
      memoryTabs(),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    ).pipe(withLines);
    const context = yield* Layer.build(diffUi.features.pipe(Layer.provide(services)));
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, props, element as never, {
      head: false,
    }).pipe(Effect.provideContext(context as unknown as Context.Context<DiffView>));
    return { element, change: (next: Props) => root.setProps(next) };
  });

const rowsOf = (element: DomElement) =>
  [...element.querySelectorAll("[data-sign]")].map((row) => ({
    tag: row.tagName.toLowerCase(),
    sign: row.children[0]?.textContent,
    line: row.getAttribute("data-line"),
    text: row.children[1]?.textContent,
  }));

const later = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 2_000 }));

const base: Props = { path: "src/dock.ts", hunks: [], notes: [], height: "content" };

const twoHunks = [
  [
    { sign: " ", line: 12, text: "const a = 1;" },
    { sign: "-", line: 13, text: "old();\tx" },
    { sign: "+", line: 13, text: "next();" },
  ],
  [{ sign: "+", line: 40, text: "export { a };" }],
] as const;

describe("the drawing of one file's diff", () => {
  it.effect(
    "draws each row with its sign, its number and its text, an ins for an added row and a del for a removed one, and a separator between hunks only",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show({ ...base, hunks: twoHunks });
        yield* later(() => element.querySelector("[data-sign]") !== null);
        expect(rowsOf(element)).toStrictEqual([
          { tag: "div", sign: " ", line: "12", text: "const a = 1;" },
          { tag: "del", sign: "-", line: "13", text: "old();\tx" },
          { tag: "ins", sign: "+", line: "13", text: "next();" },
          { tag: "ins", sign: "+", line: "40", text: "export { a };" },
        ]);
        const separators = [...element.querySelectorAll('[role="separator"]')];
        expect(separators).toHaveLength(1);
        expect(separators[0]?.previousElementSibling?.getAttribute("data-line")).toBe("13");
        expect(separators[0]?.nextElementSibling?.getAttribute("data-line")).toBe("40");
        const region = element.querySelector('[role="region"]');
        expect(region?.getAttribute("aria-label")).toBe("Diff of src/dock.ts");
        expect(region?.getAttribute("tabindex")).toBe("0");
      }).pipe(Effect.scoped),
  );

  it.effect("copies as the signs and the text of the rows, with no number in the text", () =>
    Effect.gen(function* () {
      const { element } = yield* show({ ...base, hunks: twoHunks });
      yield* later(() => element.querySelector("[data-sign]") !== null);
      expect(
        [...element.querySelectorAll("[data-sign]")].map((row) => row.textContent),
      ).toStrictEqual([" const a = 1;", "-old();\tx", "+next();", "+export { a };"]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps every row of a long diff in order and its gaps, across chunks of rows", () =>
    Effect.gen(function* () {
      const hunks = [0, 1, 2].map((hunk) =>
        Array.from({ length: 250 }, (_, at) => ({
          sign: "+" as const,
          line: hunk * 1000 + at + 1,
          text: `row ${hunk} ${at}`,
        })),
      );
      const { element } = yield* show({ ...base, hunks });
      yield* later(() => element.querySelector("[data-sign]") !== null);
      expect(rowsOf(element).map(({ text }) => text)).toStrictEqual(
        hunks.flat().map(({ text }) => text),
      );
      expect(element.querySelectorAll('[role="separator"]')).toHaveLength(2);
      const chunks = new Set(
        [...element.querySelectorAll("[data-sign]")].map((row) => row.parentElement),
      );
      expect(chunks.size).toBe(8);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "heads the diff with the path and the label of the change, with both names of a rename, and the notes below it",
    () =>
      Effect.gen(function* () {
        const { element, change } = yield* show({
          ...base,
          path: "src/quay.ts",
          from: "src/pier.ts",
          change: "renamed",
          notes: ["Renamed without changes"],
        });
        yield* later(() => element.querySelector("p") !== null);
        const header = () => element.querySelector("p")?.textContent;
        expect(header()).toContain("Renamed");
        expect(header()).toBe("Renamed src/pier.ts → src/quay.ts");
        expect(element.querySelector('[role="region"]')).toBeNull();
        expect([...element.querySelectorAll("p")].at(-1)?.textContent).toBe(
          "Renamed without changes",
        );
        change({ ...base, path: "assets/logo.png", change: "modified", notes: ["Binary file"] });
        yield* later(() => header()?.includes("assets/logo.png") === true);
        expect(header()).toBe("Modified assets/logo.png");
        change({ ...base, path: "src/gone.ts", change: "deleted", hunks: twoHunks });
        yield* later(() => header()?.includes("src/gone.ts") === true);
        expect(header()).toBe("Deleted src/gone.ts");
        change({ ...base, path: "plain.ts", hunks: twoHunks });
        yield* later(() => header() === "plain.ts");
        expect(header()).toBe("plain.ts");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the rows again when the hunks change, and not when the same hunks come again",
    () =>
      Effect.gen(function* () {
        const { element, change } = yield* show({ ...base, hunks: twoHunks });
        yield* later(() => element.querySelector("[data-sign]") !== null);
        const first = element.querySelector("[data-sign]");
        change({ ...base, hunks: twoHunks, notes: ["more"] });
        yield* later(() => element.querySelectorAll("p").length === 2);
        expect(element.querySelector("[data-sign]")).toBe(first);
        change({ ...base, hunks: [[{ sign: "+", line: 1, text: "new" }]] });
        yield* later(() => rowsOf(element).length === 1);
        expect(rowsOf(element)).toStrictEqual([{ tag: "ins", sign: "+", line: "1", text: "new" }]);
      }).pipe(Effect.scoped),
  );
});
