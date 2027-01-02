import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SessionStarter, SessionStarterEvent } from "../../api.ts";
import { StartWith } from "./start-with.ts";

const Message = UiSchema.TaggedEnum({
  Done: { session: Schema.String, sent: Schema.Boolean },
});

export const SessionStarterView = Html.component({
  name: "SessionStarter",
  props: SessionStarter.props,
  model: Schema.Struct({}),
  message: Message,
  events: SessionStarterEvent,
}).make({
  init: ($) =>
    $.set({}).run(
      StartWith.make({ text: $.props.text }).pipe(
        Command.map(({ session, sent }) => Message.Done({ session, sent })),
      ),
    ),
  update: {
    Done: ($, { session, sent }) =>
      $.emit(SessionStarterEvent.Started({ session: session as never, sent })),
  },
  view: (h) => h.span,
});
