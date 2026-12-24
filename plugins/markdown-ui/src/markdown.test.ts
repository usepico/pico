// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Image, ImagesUi } from "@usepico/images-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockView, MarkdownImage, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import type { Element, HTMLInputElement } from "happy-dom";
import { settled, show, showChanging, shownAs } from "@usepico/markdown-ui/testing";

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

// Draws an image as its alt text and the first letter of its hash.
const framesUi = UiPlugin.define(ImagesUi, {
  features: Image.toLayer(
    Html.component({
      name: "Frame",
      props: Image.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.span.attr("role", "img").children(`${h.props.alt} ${h.props.image.hash.slice(0, 1)}`),
    }),
  ),
});

const imageAt = (path: string, hash: string) =>
  Schema.decodeSync(MarkdownImage)({
    path,
    session: "01KDVDNA006WS0A7AS7VS1T4T1",
    hash: hash.repeat(64),
    mime: "image/png",
    width: 40,
    height: 20,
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

  it.effect(
    "shows a code block, and a block no plugin draws whose data holds a lang and a text, as the text of the code when no plugin provides the code block's view",
    () =>
      Effect.gen(function* () {
        const element = yield* show(
          "```plot\nx = 1\n```\n\n```ts\ny = 2\n```\n\nafter",
          [undrawnUi],
          [BlockView("pico/markdown-ui/code")],
        );
        yield* settled(() => element.querySelectorAll("pre, p").length === 3);
        expect(shownAs(element, "pre, p")).toStrictEqual(["pre: x = 1", "pre: y = 2", "p: after"]);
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
    "gives a link to an http, https or mailto URL that URL as its href, opening in a new window that the desktop app hands to the system, and leaves every other link without an href; each shows its target as its title",
    () =>
      Effect.gen(function* () {
        const element = yield* show(
          [
            "[w](https://example.com/a?b=1)",
            "[u](HTTP://Example.com)",
            "[m](mailto:a@example.com)",
            "[r](./docs/x.md)",
            "[p](src/app.ts:12)",
            "[f](file:///etc/hosts)",
            "[j](javascript:alert(1))",
            "[t](java&#x09;script:alert(1))",
            "[d](data:text/html,hi)",
            "[a](app://pico/x)",
          ].join(" "),
        );
        yield* settled(() => element.querySelectorAll("a").length === 10);
        const attributes = (link: Element) =>
          ["href", "target", "rel", "title"].map((name) => link.getAttribute(name));
        expect([...element.querySelectorAll("a")].map(attributes)).toStrictEqual([
          [
            "https://example.com/a?b=1",
            "_blank",
            "noopener noreferrer",
            "https://example.com/a?b=1",
          ],
          ["http://example.com/", "_blank", "noopener noreferrer", "HTTP://Example.com"],
          ["mailto:a@example.com", "_blank", "noopener noreferrer", "mailto:a@example.com"],
          [null, null, null, "./docs/x.md"],
          [null, null, null, "src/app.ts:12"],
          [null, null, null, "file:///etc/hosts"],
          [null, null, null, "javascript:alert(1)"],
          [null, null, null, "java\tscript:alert(1)"],
          [null, null, null, "data:text/html,hi"],
          [null, null, null, "app://pico/x"],
        ]);
      }),
  );

  it.effect(
    "draws each image with a reference by pico/images-ui's Image between the words around it, also the same one twice, two in one link and one that comes later, and leaves the others links",
    () =>
      Effect.gen(function* () {
        const said =
          "a ![x](/a.png) b ![y](/b.png) c ![x](/a.png) d ![w](https://example.com/w.png)\n\n- [![p](/a.png)![q](/b.png)](https://example.com)";
        const { element, change } = yield* showChanging(
          { text: said, images: [imageAt("/a.png", "a")] },
          [framesUi],
        );
        const paragraphs = () => [...element.querySelectorAll("p")].map((each) => each.textContent);
        yield* settled(() => element.querySelectorAll('[role="img"]').length === 3);
        expect(paragraphs()).toStrictEqual(["a x a b y c x a d w", "p aq"]);
        change({ text: said, images: [imageAt("/a.png", "a"), imageAt("/b.png", "b")] });
        yield* settled(() => element.querySelectorAll('[role="img"]').length === 5);
        expect(paragraphs()).toStrictEqual(["a x a b y b c x a d w", "p aq b"]);
        expect(
          [...element.querySelectorAll("a")].map((link) => [
            link.getAttribute("href"),
            link.textContent,
          ]),
        ).toStrictEqual([
          ["https://example.com/w.png", "w"],
          ["https://example.com/", "p aq b"],
        ]);
      }),
  );

  it.effect(
    "shows an image with a reference as the link it was, and one inside a link as its alt text, while no plugin provides Image",
    () =>
      Effect.gen(function* () {
        const element = yield* show({
          text: "a ![x](/a.png) b [![p](/a.png)](https://example.com)",
          images: [imageAt("/a.png", "a")],
        });
        yield* settled(() => element.querySelectorAll("a").length === 2);
        expect(element.querySelector("p")?.textContent).toBe("a x b p");
        expect(
          [...element.querySelectorAll("a")].map((link) => [
            link.getAttribute("title"),
            link.getAttribute("href"),
            link.textContent,
          ]),
        ).toStrictEqual([
          ["/a.png", null, "x"],
          ["https://example.com", "https://example.com/", "p"],
        ]);
      }),
  );

  it.effect("draws one image in each of several places of a block, however deep", () =>
    Effect.gen(function* () {
      const element = yield* show(
        {
          text: [
            "**![a](/a.png)** *![b](/a.png)* [![c](/a.png)](https://example.com) **x *![d](/a.png)***",
            "| ![e](/a.png) | ![f](/a.png) |\n|-|-|\n| ![g](/a.png) | ![h](/a.png) |\n| ![i](/a.png) | ![j](/a.png) |",
          ].join("\n\n"),
          images: [imageAt("/a.png", "a")],
        },
        [framesUi],
      );
      yield* settled(() => element.querySelectorAll('[role="img"]').length === 10);
      expect(
        [...element.querySelectorAll('[role="img"]')].map(({ textContent }) => textContent),
      ).toStrictEqual("a b c d e f g h i j".split(" ").map((alt) => `${alt} a`));
    }),
  );
});
