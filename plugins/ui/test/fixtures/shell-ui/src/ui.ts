import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, ToolView } from "@usepico/conversation-ui/api";
import { Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const BashView = ToolView("acme/shell-ui/bash");

const Command = Schema.Struct({ command: Schema.String });

// A bash call as the command in bold and its output in a code block, both drawn by Markdown.
const Bash = Html.component({
  name: "ShellBash",
  props: BashView.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { input, result } = h.props;
    const { command } = Option.getOrElse(Schema.decodeUnknownOption(Command)(input), () => ({
      command: "",
    }));
    const output = result === null ? "_running_" : `\`\`\`\n${result.text}\n\`\`\``;
    return h.section.attr("aria-label", "Shell").children(
      Markdown.render(h, {
        key: "run",
        props: { text: `**$ ${command}**\n\n${output}` },
        fallback: () => h.pre(result?.text ?? ""),
      }),
    );
  },
});

export default UiPlugin.define(UiPlugin.api("acme/shell-ui", { features: [BashView] }), {
  features: BashView.toLayer(Bash),
  hooks: [
    ConversationUi.hooks.tools.on("extend", (tools) => [
      ...tools,
      { tool: "bash", type: ActionName.make("acme/shell-ui/bash") },
    ]),
  ],
});
