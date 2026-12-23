import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, RowView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const type = "acme/crashing-row-ui/crash";
const Crash = RowView(type);

const CrashEntry = Schema.Struct({ kind: Schema.Literal("acme-crash"), data: Schema.Json });

const CrashRow = Html.component({
  name: "CrashRow",
  props: Crash.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: () => {
    throw new Error("the row view crashed");
  },
});

// Turns each acme-crash entry into a row of its own type, whose view throws.
export default UiPlugin.define(UiPlugin.api("acme/crashing-row-ui", { features: [Crash] }), {
  features: Crash.toLayer(CrashRow),
  hooks: [
    ConversationUi.hooks.rows.on("filter", (rows) =>
      rows.map((row) =>
        Option.match(Schema.decodeUnknownOption(CrashEntry)(row.data), {
          onNone: () => row,
          onSome: ({ data }) => ({ ...row, type: ActionName.make(type), data }),
        }),
      ),
    ),
  ],
});
