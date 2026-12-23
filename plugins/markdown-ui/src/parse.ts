import { decodeHTMLStrict as decode } from "entities/decode";
import { Marked, type MarkedToken, type Token, type Tokens } from "marked";
import { ActionName } from "@usepico/kernel-api";
import { type Block, type BlockName, blockTypes, type Inline } from "./api.ts";
import { memo } from "./memo.ts";

const marked = new Marked({ gfm: true, breaks: true });

// A target with a scheme other than these could run code or leave the window, so it stays text.
// Browsers drop control characters and spaces in a URL before they read its scheme.
const unsafe = /^(?!(?:https?|mailto):)[a-z][a-z\d+.-]*:/iu;
const schemeOf = (target: string) => target.replace(/[\p{Cc} ]/gu, "");

const merge = (inlines: ReadonlyArray<Inline>): ReadonlyArray<Inline> =>
  inlines.reduce<Array<Inline>>((merged, inline) => {
    const last = merged.at(-1);
    if (inline.kind === "text" && last?.kind === "text")
      merged[merged.length - 1] = { kind: "text", text: last.text + inline.text };
    else if (inline.kind !== "text" || inline.text.length > 0) merged.push(inline);
    return merged;
  }, []);

const inlines = (tokens: ReadonlyArray<Token> | undefined): ReadonlyArray<Inline> =>
  merge((tokens ?? []).flatMap(inline));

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

const linkTo = (href: string, children: ReadonlyArray<Inline>): ReadonlyArray<Inline> => {
  const target = decode(href);
  return unsafe.test(schemeOf(target))
    ? children
    : [{ kind: "link", href: target, children: unlink(children) }];
};

const inline = (token: Token): ReadonlyArray<Inline> => {
  const known = token as MarkedToken;
  switch (known.type) {
    case "text":
      return known.tokens === undefined
        ? [{ kind: "text", text: decode(known.text) }]
        : inlines(known.tokens);
    case "escape":
      return [{ kind: "text", text: decode(known.text) }];
    case "html":
      return [{ kind: "text", text: known.text }];
    case "codespan":
      return [{ kind: "code", text: known.text }];
    case "strong":
    case "em":
    case "del":
      return [{ kind: known.type, children: inlines(known.tokens) }];
    case "br":
      return [{ kind: "break" }];
    case "link":
      return linkTo(known.href, inlines(known.tokens));
    case "image":
      return linkTo(known.href, [
        { kind: "text", text: plain(inlines(known.tokens)) || known.href },
      ]);
    case "checkbox":
      return [];
    default:
      return [{ kind: "text", text: token.raw }];
  }
};

type Parsed = { readonly name: BlockName; readonly data: Block["data"] };

const blocks = (tokens: ReadonlyArray<Token>): ReadonlyArray<Block> =>
  tokens.flatMap(block).map(({ name, data }, index) => ({
    key: String(index),
    type: ActionName.make(blockTypes[name]),
    data,
  }));

const paragraph = (children: ReadonlyArray<Inline>): ReadonlyArray<Parsed> =>
  children.length === 0 ? [] : [{ name: "paragraph", data: { children } }];

const block = (token: Token): ReadonlyArray<Parsed> => {
  const known = token as MarkedToken;
  switch (known.type) {
    case "space":
    case "def":
    case "checkbox":
      return [];
    case "paragraph":
      return paragraph(inlines(known.tokens));
    case "text":
      return paragraph(inline(known));
    case "heading":
      return [
        {
          name: "heading",
          data: { level: Math.min(Math.max(known.depth, 1), 6), children: inlines(known.tokens) },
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
      return [{ name: "blockquote", data: { children: blocks(known.tokens) } }];
    case "list":
      return [
        {
          name: "list",
          data: {
            ordered: known.ordered,
            start: known.ordered ? (known.start === "" ? 1 : known.start) : null,
            items: known.items.map((item: Tokens.ListItem) => ({
              checked: item.task ? item.checked === true : null,
              children: blocks(item.tokens),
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
            header: known.header.map((cell) => inlines(cell.tokens)),
            rows: known.rows.map((row) => row.map((cell) => inlines(cell.tokens))),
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

export const parse = (text: string): ReadonlyArray<Block> => blocks(marked.lexer(text));

// A conversation shows the same texts on each update, so each is lexed once while it stays among the
// last ones shown.
export const parsed = memo(500, parse);
