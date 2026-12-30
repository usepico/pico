import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import type { ActionName } from "@usepico/kernel-api";
import { isMod, Layout, Links, UiPlugin } from "@usepico/ui/client";
import {
  type Block,
  BlockData,
  type BlockName,
  BlockView,
  blockTypes,
  EmbedView,
  type EmbedViewOf,
  Inline,
} from "../api.ts";
import { codeElement } from "./code.ts";
import { LevelView } from "./level.ts";
import { readsBase } from "./link-base.ts";
import styles from "./markdown.module.css";

type H<M = never> = Html.H<M>;

const web = new Set(["http:", "https:", "mailto:"]);

const webHref = (target: string) => {
  const url = URL.parse(target);
  return url !== null && web.has(url.protocol) ? url.href : undefined;
};

const linkTo = <M>(h: H<M>, target: string) => {
  const href = webHref(target);
  const link = h.a.class(styles.link, href !== undefined && styles.web).attr("title", target);
  return href === undefined
    ? link
    : link.attr("href", href).attr("target", "_blank").attr("rel", "noopener noreferrer");
};

// The keys of all the images of one block are siblings, however deep in it each image is.
interface Place {
  readonly key: string;
  readonly inLink: boolean;
  readonly base: string | null;
}

const Target = Schema.Struct({ feature: Schema.String, props: Schema.Json });

const Opening = UiSchema.TaggedEnum({
  Claimed: {
    href: Schema.String,
    base: Schema.NullOr(Schema.String),
    target: Schema.NullOr(Target),
  },
  Opened: { target: Target, where: Schema.Literals(["reuse", "beside"]) },
});

// A click opens beside with Mod, else in the place of a tab of its kind. Control+click is a right
// click on a Mac, the one platform where Control is not Mod, and opens nothing.
const placeOf = ({ ctrl, meta }: { readonly ctrl: boolean; readonly meta: boolean }) =>
  isMod({ ctrl, meta }) ? ("beside" as const) : ctrl ? undefined : ("reuse" as const);

// A link that is not a web or mail link: clickable once a handler of the links hook claims it for a Feature.
// The claim is kept while the href and the base stay as they are, so a streamed text that holds the link
// does not run the hook again.
const PathLink = Html.component({
  name: "MarkdownPathLink",
  props: Schema.Struct({
    href: Schema.String,
    base: Schema.NullOr(Schema.String),
    children: Schema.Array(Inline),
  }),
  model: Schema.Struct({ claim: Schema.NullOr(Opening.cases.Claimed) }),
  message: Opening,
}).make({
  init: () => ({ claim: null }),
  update: {
    Claimed: ($, claim) => $.evolve({ claim: () => claim }),
    Opened: ($, { target, where }) =>
      $.run(Layout.make({ feature: target.feature, props: target.props, where })),
  },
  subscriptions: ({ props: { href, base } }) => [
    Subscription.make("claim", [href, base], () =>
      Stream.unwrap(
        Effect.map(Links.runner, (run) => run(Stream.succeed({ href, base, target: null }))),
      ).pipe(Stream.map((link) => Opening.Claimed(link))),
    ),
  ],
  view: (h, { claim }) => {
    const { href, base, children } = h.props;
    const target = claim?.href === href && claim.base === base ? claim.target : null;
    const content = inlines(h, children, { key: "image", inLink: true, base });
    const link = linkTo(h, href);
    if (target === null) return link.children(...content);
    return link
      .class(styles.opens)
      .attrs({ role: "link", tabindex: "0" })
      .on("click", (click) => {
        const where = click.button === 0 ? placeOf(click) : undefined;
        return where === undefined ? undefined : Opening.Opened({ target, where });
      })
      .on(
        "keydown",
        (press) => {
          const where = press.key === "Enter" && !press.composing ? placeOf(press) : undefined;
          return where === undefined ? undefined : Opening.Opened({ target, where });
        },
        { preventDefault: false },
      )
      .children(...content);
  },
});

const inlines = <M>(
  h: H<M>,
  list: ReadonlyArray<Inline>,
  { key, inLink, base }: Place,
): ReadonlyArray<View.Content<M, EmbedViewOf<ActionName> | Layout | UiPlugin.Loaded> | string> =>
  list.map((each, index) => {
    const at = { key: `${key} ${index}`, inLink, base };
    switch (each.kind) {
      case "text":
        return each.text;
      case "strong":
        return h.strong.children(...inlines(h, each.children, at));
      case "em":
        return h.em.children(...inlines(h, each.children, at));
      case "del":
        return h.del.children(...inlines(h, each.children, at));
      case "code":
        return h.code.class(styles.inlineCode).children(each.text);
      case "link":
        return webHref(each.href) === undefined
          ? PathLink(h, {
              key: `link ${at.key}`,
              props: { href: each.href, base, children: each.children },
            })
          : linkTo(h, each.href).children(...inlines(h, each.children, { ...at, inLink: true }));
      case "embed":
        return h.span.class(styles.image).children(
          EmbedView(each.type).render(h, {
            key: at.key,
            props: { data: each.data, alt: each.alt },
            fallback: () => {
              if (inLink) return h.span.children(each.alt);
              return webHref(each.href) === undefined
                ? PathLink(h, {
                    key: `link ${at.key}`,
                    props: { href: each.href, base, children: [{ kind: "text", text: each.alt }] },
                  })
                : linkTo(h, each.href).children(each.alt);
            },
          }),
        );
      case "break":
        return h.br;
    }
  });

const alignClass = {
  left: styles.left,
  center: styles.center,
  right: styles.right,
  none: undefined,
} as const;

const level = (h: H, blocks: ReadonlyArray<Block>, key: string) =>
  LevelView(h, { key, props: { blocks } });

// What a block view needs: the blocks hook and the BlockViews of the nested level it draws.
type Needs =
  | View.Requirements<ReturnType<typeof level>>
  | EmbedViewOf<ActionName>
  | Layout
  | UiPlugin.Loaded;

const views: {
  readonly [N in BlockName]: (
    h: H,
    data: (typeof BlockData)[N]["Type"],
    base: string | null,
  ) => View.Content<never, Needs>;
} = {
  paragraph: (h, { children }, base) =>
    h.p
      .class(styles.paragraph)
      .children(...inlines(h, children, { key: "image", inLink: false, base })),
  heading: (h, { level, children }, base) =>
    h[`h${level}`]
      .class(styles.heading)
      .children(...inlines(h, children, { key: "image", inLink: false, base })),
  list: (h, { ordered, start, items }) =>
    (ordered ? h.ol.attr("start", String(start ?? 1)) : h.ul).class(styles.list).children(
      items.map((item, index) =>
        h.li
          .key(String(index))
          .class(item.checked !== null && styles.task)
          .children(
            item.checked !== null &&
              h.input
                .attr("type", "checkbox")
                .attr("disabled", "")
                .attr("aria-label", item.checked ? "Done" : "Not done")
                .checked(item.checked),
            level(h, item.children, `item ${index}`),
          ),
      ),
    ),
  blockquote: (h, { children }) =>
    h.blockquote.class(styles.quote).children(level(h, children, "children")),
  table: (h, { align, header, rows }, base) => {
    const cell = (tag: "th" | "td", content: ReadonlyArray<Inline>, row: number, column: number) =>
      h[tag]
        .key(String(column))
        .class(alignClass[align[column] ?? "none"])
        .children(...inlines(h, content, { key: `image ${row} ${column}`, inLink: false, base }));
    return h.div
      .class(styles.tableBox)
      .children(
        h.table
          .class(styles.table)
          .children(
            h.thead.children(
              h.tr.children(header.map((content, column) => cell("th", content, -1, column))),
            ),
            h.tbody.children(
              rows.map((row, index) =>
                h.tr
                  .key(String(index))
                  .children(row.map((content, column) => cell("td", content, index, column))),
              ),
            ),
          ),
      );
  },
  rule: (h) => h.hr.class(styles.rule),
  "html-as-text": (h, { text }) => h.p.class(styles.htmlText).children(text),
  code: (h, code) => codeElement(h, code),
};

const viewOf = <N extends BlockName>(name: N) => {
  const decode = Schema.decodeUnknownOption(BlockData[name]);
  const draw = views[name];
  return BlockView(blockTypes[name]).toLayer(
    Html.component({
      name: `MarkdownBlock-${name}`,
      props: BlockView(blockTypes[name]).props,
      model: Schema.Struct({}),
      message: Schema.Never,
      reads: readsBase,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => {
        const data = Option.getOrUndefined(decode(h.props.block.data));
        return data === undefined
          ? h.p
              .class(styles.fallback)
              .children(`${h.props.block.type}: ${JSON.stringify(h.props.block.data)}`)
          : draw(h, data, h.reads.base?.base ?? null);
      },
    }),
  );
};

export const blockViews = [
  viewOf("paragraph"),
  viewOf("heading"),
  viewOf("list"),
  viewOf("blockquote"),
  viewOf("table"),
  viewOf("rule"),
  viewOf("html-as-text"),
  viewOf("code"),
] as const;
