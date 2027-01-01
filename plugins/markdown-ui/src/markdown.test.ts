// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockView, EmbedView, MarkdownUi } from "@usepico/markdown-ui/api";
import { readMention } from "@usepico/mentions/api";
import { Layout, Links, UiPlugin } from "@usepico/ui/client";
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

const frame = "acme/frame-ui/frame";
const Frame = EmbedView(frame);

// Draws an embed of type acme/frame-ui/frame as its alt text and its data.
const framesUi = UiPlugin.define(UiPlugin.api("acme/frame-ui", { features: [Frame] }), {
  features: Frame.toLayer(
    Html.component({
      name: "Frame",
      props: Frame.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.span
          .attr("role", "img")
          .attr("data-in-link", String(h.props.inLink))
          .attr("data-data", JSON.stringify(h.props.data))
          .children(`${h.props.alt} ${typeof h.props.data === "string" ? h.props.data : ""}`),
    }),
  ),
});

// Claims a path link for acme/notes-ui's note page, with the href and the base as its props.
const notesUi = UiPlugin.define(UiPlugin.api("acme/notes-ui", {}), {
  hooks: [
    Links.on("final", (link) =>
      link.target === null && link.base !== null && !link.href.startsWith("tel:")
        ? {
            ...link,
            target: {
              feature: "acme/notes-ui/note-page",
              props: { href: link.href, base: link.base },
            },
          }
        : link,
    ),
  ],
});

// Claims every link for acme/harbor-ui's page, with the mention it reads from the href, if any, as its props.
const harborUi = UiPlugin.define(UiPlugin.api("acme/harbor-ui", {}), {
  hooks: [
    Links.on("final", (link) =>
      link.target === null
        ? {
            ...link,
            target: {
              feature: "acme/harbor-ui/page",
              props: { mention: readMention(link.href) ?? null },
            },
          }
        : link,
    ),
  ],
});

const localData = JSON.stringify({ href: "img/a.png", base: "/w/docs" });

const imageAt = (path: string, mark: string) => ({
  path,
  type: ActionName.make(frame),
  data: mark,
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
        expect(element.querySelector('[data-testid="markdown-ui/markdown"]')).not.toBeNull();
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
    "draws each embed between the words around it, also the same one twice, two in one link and one that comes later, and leaves the others links",
    () =>
      Effect.gen(function* () {
        const said =
          "a ![x](/a.png) b ![y](/b.png) c ![x](/a.png) d ![w](https://example.com/w.png)\n\n- [![p](/a.png)![q](/b.png)](https://example.com)";
        const { element, change } = yield* showChanging(
          { text: said, embeds: [imageAt("/a.png", "a")] },
          [framesUi],
        );
        const paragraphs = () => [...element.querySelectorAll("p")].map((each) => each.textContent);
        yield* settled(() => element.querySelectorAll('[role="img"]').length === 3);
        expect(paragraphs()).toStrictEqual(["a x a b y c x a d w", "p aq"]);
        change({ text: said, embeds: [imageAt("/a.png", "a"), imageAt("/b.png", "b")] });
        yield* settled(() => element.querySelectorAll('[role="img"]').length === 5);
        expect(paragraphs()).toStrictEqual(["a x a b y b c x a d w", "p aq b"]);
        expect(
          [...element.querySelectorAll('[role="img"]')].map((each) =>
            each.getAttribute("data-in-link"),
          ),
        ).toStrictEqual(["false", "false", "false", "true", "true"]);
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
    "shows an image with a reference as the link it was, and one inside a link as its alt text, while no plugin draws its embed",
    () =>
      Effect.gen(function* () {
        const element = yield* show({
          text: "a ![x](/a.png) b [![p](/a.png)](https://example.com)",
          embeds: [imageAt("/a.png", "a")],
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

  it.effect(
    "hands an image with empty alt text to its embed as empty text, and links it by its destination while no plugin draws the embed",
    () =>
      Effect.gen(function* () {
        const drawn = yield* show(
          { text: "![](img/a.png)", base: "/w/docs", localEmbed: ActionName.make(frame) },
          [framesUi],
        );
        yield* settled(() => drawn.querySelectorAll('[role="img"]').length === 1);
        expect(drawn.querySelector('[role="img"]')?.textContent).toBe(" ");
        const bare = yield* show({
          text: "![](img/a.png)",
          base: "/w/docs",
          localEmbed: ActionName.make(frame),
        });
        yield* settled(() => bare.querySelectorAll("a").length === 1);
        expect(bare.querySelector("a")?.textContent).toBe("img/a.png");
      }),
  );

  it.effect(
    "draws the local embed of each image with a local destination with the base of the text",
    () =>
      Effect.gen(function* () {
        const element = yield* show(
          {
            text: "![a](img/a.png) ![w](https://example.com/w.png)",
            base: "/w/docs",
            localEmbed: ActionName.make(frame),
          },
          [framesUi],
        );
        yield* settled(() => element.querySelectorAll('[role="img"]').length === 1);
        expect(element.querySelector('[role="img"]')?.getAttribute("data-data")).toBe(localData);
        expect(element.querySelectorAll("a").length).toBe(1);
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
          embeds: [imageAt("/a.png", "a")],
        },
        [framesUi],
      );
      yield* settled(() => element.querySelectorAll('[role="img"]').length === 10);
      expect(
        [...element.querySelectorAll('[role="img"]')].map(({ textContent }) => textContent),
      ).toStrictEqual("a b c d e f g h i j".split(" ").map((alt) => `${alt} a`));
    }),
  );

  describe("links", () => {
    const feature = "acme/notes-ui/note-page";
    const props = { href: "a.md", base: "/tmp/w" };

    // Shows [a](a.md) with notesUi and answers the claimed link and what each event on it opens.
    const shownLink = Effect.gen(function* () {
      const opened: Array<Parameters<typeof Layout.make>[0]> = [];
      const element = yield* show({ text: "[a](a.md)", base: "/tmp/w" }, [notesUi], [], opened);
      yield* settled(() => element.querySelector('a[role="link"]') !== null);
      const link = element.querySelector("a") as unknown as EventTarget;
      const fire = (event: Event, expected: number) =>
        Effect.gen(function* () {
          link.dispatchEvent(event);
          yield* settled(() => opened.length >= expected);
          yield* settled(() => opened.length > expected);
          return opened.length;
        });
      return { link, opened, fire };
    });

    const mouse = (init: MouseEventInit = {}) =>
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
    const key = (name: string, init: KeyboardEventInit = {}) =>
      new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });

    const onPlatform = (platform: string) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const before = Object.getOwnPropertyDescriptor(navigator, "platform");
          Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
          return before;
        }),
        (before) =>
          Effect.sync(() => {
            if (before === undefined) Reflect.deleteProperty(navigator, "platform");
            else Object.defineProperty(navigator, "platform", before);
          }),
      );

    it.effect(
      "makes a link a handler claims clickable and keyboard operable, and leaves an unclaimed one inert",
      () =>
        Effect.gen(function* () {
          const element = yield* show(
            { text: "[a](a.md) and [b](https://example.com) and [c](tel:+1)", base: "/tmp/w" },
            [notesUi],
          );
          yield* settled(() => element.querySelector('a[role="link"]') !== null);
          expect(
            [...element.querySelectorAll("a")].map((link) => [
              link.textContent,
              link.getAttribute("role"),
              link.getAttribute("tabindex"),
              link.getAttribute("href"),
            ]),
          ).toStrictEqual([
            ["a", "link", "0", null],
            ["b", null, null, "https://example.com/"],
            ["c", null, null, null],
          ]);
        }),
    );

    it.effect(
      "gives the base to links in a list item, a table cell, a blockquote and the fallback link of an image",
      () =>
        Effect.gen(function* () {
          const element = yield* show(
            {
              text: ["- [l](l.md)", "> [q](q.md)", "| h |\n|-|\n| [t](t.md) |", "![i](i.png)"].join(
                "\n\n",
              ),
              embeds: [imageAt("i.png", "a")],
              base: "/tmp/w",
            },
            [notesUi],
          );
          yield* settled(() => element.querySelectorAll('a[role="link"]').length === 4);
          expect(shownAs(element, 'a[role="link"]')).toStrictEqual([
            "a: l",
            "a: q",
            "a: t",
            "a: i",
          ]);
        }),
    );

    it.effect(
      "keeps the focus on a claimed link, and its role, while the text grows after it and inside it",
      () =>
        Effect.gen(function* () {
          const { element, change } = yield* showChanging(
            { text: "[a](a.md) and", base: "/tmp/w" },
            [notesUi],
          );
          yield* settled(() => element.querySelector('a[role="link"]') !== null);
          const link = element.querySelector("a") as unknown as HTMLElement;
          link.focus();
          expect(document.activeElement).toBe(link);
          const roles: Array<string | null> = [];
          const watch = new MutationObserver(() => roles.push(link.getAttribute("role")));
          watch.observe(link, { attributes: true, attributeFilter: ["role"] });
          change({ text: "[a](a.md) and then more words", base: "/tmp/w" });
          yield* settled(() => element.textContent === "a and then more words");
          change({ text: "[ab](a.md) and then more words", base: "/tmp/w" });
          yield* settled(() => element.textContent === "ab and then more words");
          watch.disconnect();
          expect(element.querySelector("a")).toBe(link);
          expect(document.activeElement).toBe(link);
          expect(link.getAttribute("role")).toBe("link");
          expect(roles).toStrictEqual([]);
        }),
    );

    it.effect("gives a handler the href and the base the text has", () =>
      Effect.gen(function* () {
        const { fire, opened } = yield* shownLink;
        yield* fire(mouse(), 1);
        expect(opened).toStrictEqual([{ feature, props, where: "reuse" }]);
      }),
    );

    it.effect(
      "opens a click in place, a click or Enter with Control beside, on a platform where Control is Mod",
      () =>
        Effect.gen(function* () {
          yield* onPlatform("Win32");
          const { fire, opened } = yield* shownLink;
          yield* fire(mouse({ ctrlKey: true }), 1);
          yield* fire(key("Enter"), 2);
          yield* fire(key("Enter", { ctrlKey: true }), 3);
          expect(opened.map(({ where }) => where)).toStrictEqual(["beside", "reuse", "beside"]);
        }),
    );

    it.effect(
      "opens a click with Command beside on a Mac, and opens nothing for Control+click or a key other than Enter",
      () =>
        Effect.gen(function* () {
          yield* onPlatform("MacIntel");
          const { fire, opened } = yield* shownLink;
          yield* fire(mouse({ metaKey: true }), 1);
          yield* fire(mouse({ ctrlKey: true }), 1);
          yield* fire(mouse({ ctrlKey: true, metaKey: true }), 1);
          yield* fire(mouse({ button: 2 }), 1);
          yield* fire(mouse({ button: 1 }), 1);
          yield* fire(key("a"), 1);
          yield* fire(key("Enter", { ctrlKey: true }), 1);
          yield* fire(key("Enter"), 2);
          expect(opened.map(({ where }) => where)).toStrictEqual(["beside", "reuse"]);
        }),
    );

    describe("a mention in a reply", () => {
      const harbor = "mention:acme/harbor/note?id=%2Fa%20b";
      const shownLinks = Effect.gen(function* () {
        const opened: Array<Parameters<typeof Layout.make>[0]> = [];
        const element = yield* show(
          `[@harbor](${harbor}) and [site](site.md)`,
          [harborUi],
          [],
          opened,
        );
        yield* settled(() => element.querySelectorAll('a[role="link"]').length === 2);
        const [mention, plain] = [
          ...element.querySelectorAll("a"),
        ] as unknown as Array<EventTarget>;
        const fire = (link: EventTarget | undefined, event: Event) =>
          Effect.gen(function* () {
            const before = opened.length;
            link?.dispatchEvent(event);
            yield* settled(() => opened.length > before);
            return opened.at(-1);
          });
        return { mention, plain, fire, opened };
      });

      it.effect(
        "opens a click on it with reveal, so that a session it names never takes the place of the conversation, and a click on another link with reuse",
        () =>
          Effect.gen(function* () {
            const { mention, plain, fire } = yield* shownLinks;
            expect(yield* fire(mention, mouse())).toStrictEqual({
              feature: "acme/harbor-ui/page",
              props: { mention: { type: "acme/harbor/note", id: "/a b" } },
              where: "reveal",
            });
            expect((yield* fire(plain, mouse()))?.where).toBe("reuse");
            expect((yield* fire(mention, key("Enter")))?.where).toBe("reveal");
          }),
      );

      it.effect("opens it beside with Mod", () =>
        Effect.gen(function* () {
          yield* onPlatform("Win32");
          const { mention, fire } = yield* shownLinks;
          expect((yield* fire(mention, mouse({ ctrlKey: true })))?.where).toBe("beside");
          expect((yield* fire(mention, key("Enter", { ctrlKey: true })))?.where).toBe("beside");
        }),
      );
    });

    describe("a click that ends a selection", () => {
      const selectText = (link: EventTarget) => {
        const text = (link as unknown as { firstChild: Node }).firstChild;
        document.getSelection()?.setBaseAndExtent(text, 0, text, 1);
      };

      it.effect("opens nothing, while Enter still opens", () =>
        Effect.gen(function* () {
          const { link, fire, opened } = yield* shownLink;
          selectText(link);
          yield* fire(mouse({ detail: 1 }), 0);
          expect(opened).toStrictEqual([]);
          yield* fire(key("Enter"), 1);
          expect(opened).toHaveLength(1);
          document.getSelection()?.removeAllRanges();
          yield* fire(mouse({ detail: 1 }), 2);
          expect(opened).toHaveLength(2);
        }),
      );

      it.effect("opens for a click without a press, as a screen reader sends it", () =>
        Effect.gen(function* () {
          const { link, fire, opened } = yield* shownLink;
          selectText(link);
          yield* fire(mouse({ detail: 0 }), 1);
          expect(opened).toHaveLength(1);
        }),
      );
    });
  });
});
