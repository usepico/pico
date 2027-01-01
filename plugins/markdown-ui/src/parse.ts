import { decodeHTMLStrict as decode } from "entities/decode";
import type { MarkedToken, Token, Tokens } from "marked";
import { ActionName } from "@usepico/kernel-api";
import { type Block, type BlockName, blockTypes, type Embed, type Inline } from "./api.ts";
import { marked } from "./marked.ts";
import { memo } from "./memo.ts";
import { isLocalDestination } from "./web.ts";

interface Embeds {
  readonly named: ReadonlyMap<string, Embed>;
  // The embed type of every image whose destination is local and has no embed of its own, with the folder its data names.
  readonly local: { readonly type: ActionName; readonly base: string | null } | undefined;
}

const noEmbeds: Embeds = { named: new Map(), local: undefined };

const merge = (inlines: ReadonlyArray<Inline>): ReadonlyArray<Inline> =>
  inlines.reduce<Array<Inline>>((merged, inline) => {
    const last = merged.at(-1);
    if (inline.kind === "text" && last?.kind === "text")
      merged[merged.length - 1] = { kind: "text", text: last.text + inline.text };
    else if (inline.kind !== "text" || inline.text.length > 0) merged.push(inline);
    return merged;
  }, []);

const inlines = (tokens: ReadonlyArray<Token> | undefined, embeds: Embeds): ReadonlyArray<Inline> =>
  merge((tokens ?? []).flatMap((token) => inline(token, embeds)));

const unlink = (inlines: ReadonlyArray<Inline>): ReadonlyArray<Inline> =>
  merge(
    inlines.flatMap((each): ReadonlyArray<Inline> =>
      each.kind === "link"
        ? unlink(each.children)
        : each.kind === "strong" || each.kind === "em" || each.kind === "del"
          ? [{ kind: each.kind, children: unlink(each.children) }]
          : [each],
    ),
  );

// An image's alt text is plain text, so its label keeps the text of its inline formatting only.
const plain = (list: ReadonlyArray<Inline>): string =>
  list
    .map((each) => ("text" in each ? each.text : "children" in each ? plain(each.children) : " "))
    .join("");

const linkTo = (href: string, children: ReadonlyArray<Inline>): ReadonlyArray<Inline> => [
  { kind: "link", href: decode(href), children: unlink(children) },
];

const inline = (token: Token, embeds: Embeds): ReadonlyArray<Inline> => {
  const known = token as MarkedToken;
  switch (known.type) {
    case "text":
      return known.tokens === undefined
        ? [{ kind: "text", text: decode(known.text) }]
        : inlines(known.tokens, embeds);
    case "escape":
      return [{ kind: "text", text: decode(known.text) }];
    case "html":
      return [{ kind: "text", text: known.text }];
    case "codespan":
      return [{ kind: "code", text: known.text }];
    case "strong":
    case "em":
    case "del":
      return [{ kind: known.type, children: inlines(known.tokens, embeds) }];
    case "br":
      return [{ kind: "break" }];
    case "link":
      return linkTo(known.href, inlines(known.tokens, embeds));
    case "image": {
      const href = decode(known.href);
      const written = plain(inlines(known.tokens, noEmbeds));
      const named = embeds.named.get(href);
      const local =
        named === undefined && embeds.local !== undefined && isLocalDestination(href)
          ? { path: href, type: embeds.local.type, data: { href, base: embeds.local.base } }
          : undefined;
      const embed = named ?? local;
      return embed === undefined
        ? linkTo(known.href, [{ kind: "text", text: written || known.href }])
        : [
            {
              kind: "embed",
              href,
              alt: local === undefined ? written || known.href : written,
              type: embed.type,
              data: embed.data,
            },
          ];
    }
    case "checkbox":
      return [];
    default:
      return [{ kind: "text", text: token.raw }];
  }
};

type Parsed = { readonly name: BlockName; readonly data: Block["data"] };

const blocks = (tokens: ReadonlyArray<Token>, embeds: Embeds): ReadonlyArray<Block> =>
  tokens
    .flatMap((token) => block(token, embeds))
    .map(({ name, data }, index) => ({
      key: String(index),
      type: ActionName.make(blockTypes[name]),
      data,
    }));

const paragraph = (children: ReadonlyArray<Inline>): ReadonlyArray<Parsed> =>
  children.length === 0 ? [] : [{ name: "paragraph", data: { children } }];

const block = (token: Token, embeds: Embeds): ReadonlyArray<Parsed> => {
  const known = token as MarkedToken;
  switch (known.type) {
    case "space":
    case "def":
    case "checkbox":
      return [];
    case "paragraph":
      return paragraph(inlines(known.tokens, embeds));
    case "text":
      return paragraph(inline(known, embeds));
    case "heading":
      return [
        {
          name: "heading",
          data: {
            level: Math.min(Math.max(known.depth, 1), 6),
            children: inlines(known.tokens, embeds),
          },
        },
      ];
    case "code":
      return [
        {
          name: "code",
          data: {
            lang: known.lang?.match(/^\S+/u)?.[0] ?? "",
            text: known.text,
          },
        },
      ];
    case "blockquote":
      return [{ name: "blockquote", data: { children: blocks(known.tokens, embeds) } }];
    case "list":
      return [
        {
          name: "list",
          data: {
            ordered: known.ordered,
            start: known.ordered ? (known.start === "" ? 1 : known.start) : null,
            items: known.items.map((item: Tokens.ListItem) => ({
              checked: item.task ? item.checked === true : null,
              children: blocks(item.tokens, embeds),
            })),
          },
        },
      ];
    case "table":
      return [
        {
          name: "table",
          data: {
            align: known.align,
            header: known.header.map((cell) => inlines(cell.tokens, embeds)),
            rows: known.rows.map((row) => row.map((cell) => inlines(cell.tokens, embeds))),
          },
        },
      ];
    case "hr":
      return [{ name: "rule", data: {} }];
    case "html":
      return [{ name: "html-as-text", data: { text: known.raw.replace(/\n+$/u, "") } }];
    default:
      return paragraph([{ kind: "text", text: token.raw.replace(/\n+$/u, "") }]);
  }
};

export const parse = (
  text: string,
  embeds: ReadonlyArray<Embed> = [],
  local?: { readonly type: ActionName; readonly base: string | null },
): ReadonlyArray<Block> =>
  blocks(marked.lexer(text), { named: new Map(embeds.map((embed) => [embed.path, embed])), local });

// A conversation shows the same texts on each update, so each is lexed once while it stays among the
// last ones shown. A parsed text takes about 20 times its length in heap, so the texts kept also have
// to fit in 2 million characters.
export const parsed = memo({ entries: 500, characters: 2_000_000 }, parse, (...args) =>
  JSON.stringify(args),
);
