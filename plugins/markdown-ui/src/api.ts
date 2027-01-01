import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export { MarkdownUiApi } from "./plugin-api.ts";
export { parse } from "./parse.ts";
export { type EmbedOf, replyEmbeds, type WebEmbedOf } from "./reply-embeds.ts";

// A block's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Block = Schema.Struct({ key: Schema.String, type: ActionName, data: Schema.Json });
export type Block = typeof Block.Type;

export type Inline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "strong"; readonly children: ReadonlyArray<Inline> }
  | { readonly kind: "em"; readonly children: ReadonlyArray<Inline> }
  | { readonly kind: "del"; readonly children: ReadonlyArray<Inline> }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "link"; readonly href: string; readonly children: ReadonlyArray<Inline> }
  | {
      readonly kind: "embed";
      readonly href: string;
      readonly alt: string;
      readonly type: ActionName;
      readonly data: Schema.Json;
    }
  | { readonly kind: "break" };

const Inlines = Schema.Array(Schema.suspend((): Schema.Codec<Inline, unknown> => Inline));

export const Inline = Schema.Union([
  Schema.Struct({ kind: Schema.tag("text"), text: Schema.String }),
  Schema.Struct({ kind: Schema.tag("strong"), children: Inlines }),
  Schema.Struct({ kind: Schema.tag("em"), children: Inlines }),
  Schema.Struct({ kind: Schema.tag("del"), children: Inlines }),
  Schema.Struct({ kind: Schema.tag("code"), text: Schema.String }),
  Schema.Struct({ kind: Schema.tag("link"), href: Schema.String, children: Inlines }),
  Schema.Struct({
    kind: Schema.tag("embed"),
    href: Schema.String,
    alt: Schema.String,
    type: ActionName,
    data: Schema.Json,
  }),
  Schema.Struct({ kind: Schema.tag("break") }),
]);

export const BlockData = {
  paragraph: Schema.Struct({ children: Inlines }),
  heading: Schema.Struct({ level: Schema.Literals([1, 2, 3, 4, 5, 6]), children: Inlines }),
  list: Schema.Struct({
    ordered: Schema.Boolean,
    start: Schema.NullOr(Schema.Int),
    items: Schema.Array(
      Schema.Struct({ checked: Schema.NullOr(Schema.Boolean), children: Schema.Array(Block) }),
    ),
  }),
  blockquote: Schema.Struct({ children: Schema.Array(Block) }),
  table: Schema.Struct({
    align: Schema.Array(Schema.NullOr(Schema.Literals(["left", "center", "right"]))),
    header: Schema.Array(Inlines),
    rows: Schema.Array(Schema.Array(Inlines)),
  }),
  rule: Schema.Struct({}),
  "html-as-text": Schema.Struct({ text: Schema.String }),
  code: Schema.Struct({ lang: Schema.String, text: Schema.String }),
} as const;

export type BlockName = keyof typeof BlockData;

export const blockTypes = {
  paragraph: "pico/markdown-ui/paragraph",
  heading: "pico/markdown-ui/heading",
  list: "pico/markdown-ui/list",
  blockquote: "pico/markdown-ui/blockquote",
  table: "pico/markdown-ui/table",
  rule: "pico/markdown-ui/rule",
  "html-as-text": "pico/markdown-ui/html-as-text",
  code: "pico/markdown-ui/code",
} as const satisfies Record<BlockName, `pico/markdown-ui/${BlockName}`>;

const outsideOwnTypes = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Block>>): string | undefined => {
  const id = ({ key, type }: Block) => `${key}\0${type}`;
  const left = new Map<string, number>();
  for (const block of input) left.set(id(block), (left.get(id(block)) ?? 0) + 1);
  // Each output block uses up one input block with its key and type, so a second copy counts as added.
  const added = output.find((block) => {
    const count = left.get(id(block)) ?? 0;
    left.set(id(block), count - 1);
    return count <= 0 && !block.type.startsWith(`${plugin}/`);
  });
  return added === undefined
    ? undefined
    : `added a block of type ${added.type}, which is outside ${plugin}/`;
};

export const Blocks = UiHook.define({
  description:
    "The blocks of one level of a markdown text that pico/markdown-ui shows, in order: the top level of the text, or the children of one list item or blockquote, each level a run of its own. The value starts as pico/markdown-ui's parse of that level, with blocks of its types paragraph, heading, list, blockquote, table, rule, html-as-text and code under pico/markdown-ui/, each keyed by its index in the level; a code block's data is the fence's lang, its info string's first word or \"\" when it names none, and its text. A handler may keep, change or drop any block, such as turning a code block whose lang it draws into a block of its own type, and adds blocks only of types under its own plugin name, such as acme/chart-ui/chart for acme/chart-ui; a handler that adds a block of another plugin's type, throws or returns blocks the schema rejects is skipped. Each block shows by the BlockView of its type; a block of a type no plugin draws shows as a code block when its data still holds a lang and a text, else as one line of text.",
  value: Schema.Array(Block),
  onFailure: "skip",
  check: outsideOwnTypes,
});

declare const BlockViewType: unique symbol;
export interface BlockViewOf<T extends string> {
  readonly [BlockViewType]: T;
  readonly key: `feature/${T}/block-view`;
}

const blockViewOf = <T extends string>(type: T) =>
  Feature.Service<BlockViewOf<T>>()(`${type}/block-view`, {
    props: Schema.Struct({ block: Block }),
  });

const blockViews = new Map<string, unknown>();

// The Feature that draws a block of this type. The plugin that owns the type provides it, and another
// plugin restyles the type by naming this Feature in its replaces.
export const BlockView = <const T extends string>(type: T): ReturnType<typeof blockViewOf<T>> => {
  const known = blockViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof blockViewOf<T>>;
  const view = blockViewOf(type);
  blockViews.set(type, view);
  return view;
};

declare const EmbedViewType: unique symbol;
export interface EmbedViewOf<T extends string> {
  readonly [EmbedViewType]: T;
  readonly key: `feature/${T}/embed-view`;
}

const embedViewOf = <T extends string>(type: T) =>
  Feature.Service<EmbedViewOf<T>>()(`${type}/embed-view`, {
    props: Schema.Struct({ data: Schema.Json, alt: Schema.String, inLink: Schema.Boolean }),
  });

const embedViews = new Map<string, unknown>();

export const EmbedView = <const T extends string>(type: T): ReturnType<typeof embedViewOf<T>> => {
  const known = embedViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof embedViewOf<T>>;
  const view = embedViewOf(type);
  embedViews.set(type, view);
  return view;
};

export const Embed = Schema.Struct({ path: Schema.String, type: ActionName, data: Schema.Json });
export type Embed = typeof Embed.Type;

export class Markdown extends Feature.Service<Markdown>()("pico/markdown-ui/markdown", {
  props: Schema.Struct({
    text: Schema.String,
    embeds: Schema.optionalKey(Schema.Array(Embed)),
    base: Schema.optionalKey(Schema.String),
    localEmbed: Schema.optionalKey(ActionName),
  }),
}) {}

export const MarkdownUi = UiPlugin.api("pico/markdown-ui", {
  features: [
    Markdown,
    BlockView(blockTypes.paragraph),
    BlockView(blockTypes.heading),
    BlockView(blockTypes.list),
    BlockView(blockTypes.blockquote),
    BlockView(blockTypes.table),
    BlockView(blockTypes.rule),
    BlockView(blockTypes["html-as-text"]),
    BlockView(blockTypes.code),
  ],
  hooks: { blocks: Blocks },
});
