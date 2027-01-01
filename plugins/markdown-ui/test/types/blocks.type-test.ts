// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import { type Block, BlockView, EmbedView, Markdown, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const kept = MarkdownUi.hooks.blocks.on("filter", (blocks) =>
  blocks.filter((block: Block) => block.type !== "pico/markdown-ui/rule"),
);
// @ts-expect-error a blocks handler that answers a number
export const counted = MarkdownUi.hooks.blocks.on("filter", (blocks) => blocks.length);

declare const markdown: Layer.Layer<Markdown>;

export const withoutBlockViews = UiPlugin.define(MarkdownUi, {
  // @ts-expect-error features without the BlockViews of markdown-ui's own block types
  features: markdown,
});

const Chart = BlockView("acme/chart-ui/chart");
const ChartUi = UiPlugin.api("acme/chart-ui", { features: [Chart] });
declare const chartBlock: Component.Mountable<{ readonly block: Block }, never>;
const otherView = BlockView("acme/chart-ui/other").toLayer(chartBlock);

export const wrongView = UiPlugin.define(ChartUi, {
  // @ts-expect-error a BlockView of another type than the api names
  features: otherView,
});

const ChartView = Html.component({
  name: "Chart",
  props: Chart.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      BlockView("pico/markdown-ui/code").render(h, {
        props: { block: h.props.block },
        fallback: () => h.p("…"),
      }),
      Markdown.render(h, { props: { text: h.props.block.key }, fallback: () => h.p("…") }),
    ),
});

export const rendersOtherViews = UiPlugin.define(ChartUi, { features: Chart.toLayer(ChartView) });

const TextOnly = Html.component({
  name: "TextOnly",
  props: Schema.Struct({ text: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(h.props.text) });

// @ts-expect-error a BlockView whose props are not { block }
const textView = Chart.toLayer(TextOnly);
export const wrongProps = UiPlugin.define(ChartUi, { features: textView });

const Code = BlockView("pico/markdown-ui/code");
const Plain = Html.component({
  name: "Plain",
  props: Code.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.pre(h.props.block.key) });

export const restylesCode = UiPlugin.define(UiPlugin.api("acme/plain-code-ui", {}), {
  replaces: Code.toLayer(Plain),
});

// @ts-expect-error an api that lists markdown-ui's BlockView of its own block type
export const listsMarkdownUis = UiPlugin.api("pico/tree-ui", { features: [Code] });

const Frame = EmbedView("acme/frame-ui/frame");
type EmbedInLink = (typeof Frame.props.Type)["inLink"];
export const embedIsToldAboutLinks: EmbedInLink = true;
