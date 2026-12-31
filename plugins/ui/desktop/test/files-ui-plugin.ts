// A plugin of the user's that opens pages of pico/files-ui and offers a viewer for .csv files and one for .bin files that draws the size and the first byte of the file, and both for .both files, written against the public API only.
import type { Files } from "./user-plugins.ts";

export interface Opening {
  readonly label: string;
  readonly path: string;
  readonly line?: { readonly from: number; readonly to: number };
}

export const filesDemo = (
  openings: ReadonlyArray<Opening>,
  where: "tab" | "reuse" = "tab",
): Files => ({
  "package.json": JSON.stringify({
    name: "@me/files-demo",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/files-demo", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": `import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Layout, UiPlugin } from "@usepico/ui/client";
import { FilePage, FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";

const openings: ReadonlyArray<{ label: string; path: string; line?: { from: number; to: number } }> = ${JSON.stringify(openings)};
const columns = "me/files-demo/columns";
const size = "me/files-demo/size";

class Demo extends Feature.Service<Demo>()("me/files-demo/demo", { props: Schema.Struct({}) }) {}

const Message = UiSchema.TaggedEnum({ Opened: { index: Schema.Int } });

const DemoView = Html.component({
  name: "Demo",
  props: Demo.props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Opened: ($, { index }) => {
      const { path, line } = openings[index];
      return $.run(Layout.open(FilePage, line === undefined ? { path } : { path, line }, { where: ${JSON.stringify(where)} }));
    },
  },
  view: (h) =>
    h.div.children(
      openings.map(({ label }, index) =>
        h.button.key(label).on("click", Message.Opened({ index })).children(label),
      ),
    ),
});

export default UiPlugin.define(UiPlugin.api("me/files-demo", { features: [Demo, FileView(columns), FileView(size)] }), {
  features: Layer.mergeAll(
    Demo.toLayer(DemoView),
    FileView(columns).toLayer(
      FileViewer.text((h, { text }) =>
        h.table
          .attr("aria-label", "columns")
          .children(
            h.tbody.children(
              text
                .trim()
                .split("\\n")
                .map((row, at) => h.tr.key(String(at)).children(row.split(",").map((cell, to) => h.td.key(String(to)).children(cell)))),
            ),
          ),
      ),
    ),
    FileView(size).toLayer(
      FileViewer.bytes((h, { data }) =>
        h.p.attr("aria-label", "size").children([data.length, "bytes, first", data[0] ?? "none"].join(" ")),
      ),
    ),
  ),
  tabs: [Demo],
  hooks: [
    FilesUi.offer(columns, (file) => file.kind === "file" && file.path.endsWith(".csv") || file.path.endsWith(".both")),
    FilesUi.offer(size, (file) => file.kind === "file" && file.path.endsWith(".bin") || file.path.endsWith(".both")),
  ],
});
`,
});
