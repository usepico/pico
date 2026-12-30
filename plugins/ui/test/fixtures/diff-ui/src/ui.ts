import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, ToolContent, ToolView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const EditView = ToolView("acme/diff-ui/edit");

const Output = Schema.Struct({ path: Schema.String, diff: Schema.String });

// An edit as the file's path and how many lines it changed; a call that failed shows as before.
const Edit = Html.component({
  name: "DiffEdit",
  props: EditView.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const output = Option.getOrUndefined(
      Schema.decodeUnknownOption(Output)(h.props.result?.output),
    );
    if (h.props.result?.failed !== false || output === undefined)
      return ToolContent.render(h, { key: "content", props: h.props, fallback: () => h.span });
    const changed = output.diff.split("\n").filter((row) => /^[+-]/u.test(row)).length;
    return h.p
      .attr("aria-label", "Edit summary")
      .children(`${output.path}: ${changed} lines changed`);
  },
});

// Takes edit from pico/edit-ui by dropping its entry before adding its own.
export default UiPlugin.define(UiPlugin.api("acme/diff-ui", { features: [EditView] }), {
  features: EditView.toLayer(Edit),
  hooks: [
    ConversationUi.hooks.tools.on("extend", (tools) => [
      ...tools.filter(({ tool }) => tool !== "edit"),
      { tool: "edit", type: ActionName.make("acme/diff-ui/edit") },
    ]),
  ],
});
