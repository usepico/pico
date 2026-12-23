// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockView, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import type { HTMLInputElement, Window } from "happy-dom";
import { settled, show, shownAs } from "@usepico/markdown-ui/testing";

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

const chartType = ActionName.make("acme/chart-ui/chart");
const Chart = BlockView("acme/chart-ui/chart");

const retyped = (
  blocks: ReadonlyArray<Block>,
  lang: string,
  type: ActionName,
  data?: Block["data"],
) =>
  blocks.map((block) =>
    block.type === "pico/markdown-ui/code" && (block.data as { lang?: unknown }).lang === lang
      ? { ...block, type, data: data ?? block.data }
      : block,
  );

// Claims chart fences and draws them.
const chartUi = UiPlugin.define(UiPlugin.api("acme/chart-ui", { features: [Chart] }), {
  features: Chart.toLayer(
    Html.component({
      name: "ChartBlock",
      props: Chart.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => h.figure(`chart of ${(h.props.block.data as { text: string }).text}`),
    }),
  ),
  hooks: [MarkdownUi.hooks.blocks.on("filter", (blocks) => retyped(blocks, "chart", chartType))],
});

// Claims plot fences, and stats fences with data of its own, and draws neither.
const undrawnUi = UiPlugin.define(UiPlugin.api("acme/undrawn-ui", {}), {
  hooks: [
    MarkdownUi.hooks.blocks.on("filter", (blocks) =>
      retyped(
        retyped(blocks, "plot", ActionName.make("acme/undrawn-ui/plot")),
        "stats",
        ActionName.make("acme/undrawn-ui/stats"),
        { values: [1, 2] },
      ),
    ),
  ],
});

// Adds a heading of markdown-ui's type, which the hook does not allow.
const squatterUi = UiPlugin.define(UiPlugin.api("acme/squatter-ui", {}), {
  hooks: [
    MarkdownUi.hooks.blocks.on("extend", (blocks) => [
      ...blocks,
      {
        key: "squat",
        type: ActionName.make("pico/markdown-ui/heading"),
        data: { level: 1, children: [{ kind: "text", text: "squatted" }] },
      },
    ]),
  ],
});

describe("Markdown", () => {
  it.effect(
    "runs the blocks hook on each level, so a fence in a list item or a blockquote is claimed too",
    () =>
      Effect.gen(function* () {
        const element = yield* show(
          "```chart\ntop\n```\n\n- item\n\n  ```chart\n  in list\n  ```\n\n> ```chart\n> in quote\n> ```",
          [chartUi],
        );
        yield* settled(() => element.querySelectorAll("figure").length === 3);
        expect(shownAs(element, "figure")).toStrictEqual([
          "figure: chart of top",
          "figure: chart of in list",
          "figure: chart of in quote",
        ]);
        expect(element.querySelectorAll("pre")).toHaveLength(0);
      }),
  );

  it.effect(
    "shows a block of a type no plugin draws as a code block while its data holds a lang and a text, else as one line of its type and data",
    () =>
      Effect.gen(function* () {
        const element = yield* show("```plot\nx = 1\n```\n\n```stats\n1 2\n```", [undrawnUi]);
        yield* settled(() => element.querySelectorAll("pre, p").length === 2);
        expect(shownAs(element, "pre, p")).toStrictEqual([
          "pre: x = 1",
          'p: acme/undrawn-ui/stats: {"values":[1,2]}',
        ]);
      }),
  );

  it.effect("skips a handler that adds a block of markdown-ui's type and draws the rest", () =>
    Effect.gen(function* () {
      const element = yield* show("# Kept\n\ntext", [squatterUi]);
      yield* settled(() => element.querySelectorAll("h1, p").length === 2);
      expect(shownAs(element, "h1, h2, p")).toStrictEqual(["h1: Kept", "p: text"]);
    }),
  );

  it.effect("shows a task item's checkbox checked or not, and disabled either way", () =>
    Effect.gen(function* () {
      const element = yield* show("- [x] shipped\n- [ ] drafted");
      yield* settled(() => element.querySelector("ul")?.textContent === "shippeddrafted");
      expect(
        [...element.querySelectorAll("li")].map((item) => {
          const box = item.querySelector("input") as HTMLInputElement | null;
          return [item.textContent, box?.checked, box?.disabled];
        }),
      ).toStrictEqual([
        ["shipped", true, true],
        ["drafted", false, true],
      ]);
    }),
  );

  it.effect(
    "colors a fence of a language highlights knows and shows one it does not know as its text",
    () =>
      Effect.gen(function* () {
        const element = yield* show(
          "```ts\nconst n = 1\n```\n\n```nonsense-lang\nconst n = 1\n```",
        );
        yield* settled(() => element.querySelectorAll("pre").length === 2);
        const [known, unknown] = [...element.querySelectorAll("pre code")];
        expect([known?.textContent, unknown?.textContent]).toStrictEqual([
          "const n = 1",
          "const n = 1",
        ]);
        expect(known?.querySelector("span")?.textContent).toBe("const ");
        expect(unknown?.querySelectorAll("span")).toHaveLength(0);
      }),
  );

  it.effect(
    "shows a link's target as its title and gives it no href, so neither a click nor a middle click leaves the page",
    () =>
      Effect.gen(function* () {
        const element = yield* show("See [x](https://example.com).");
        yield* settled(() => element.querySelector("a") !== null);
        const link = element.querySelector("a");
        const url = dom.location.href;
        link?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, cancelable: true }));
        link?.dispatchEvent(
          new dom.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
        );
        expect([
          link?.getAttribute("title"),
          link?.hasAttribute("href"),
          dom.location.href,
        ]).toStrictEqual(["https://example.com", false, url]);
      }),
  );
});
