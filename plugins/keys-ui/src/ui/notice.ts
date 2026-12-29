import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { KeysNotice } from "../api.ts";
import styles from "./keys.module.css";

export const noticeFor = "3 seconds";

// The line that says why a command did not act. It stays in the page, empty, so that a screen reader
// hears the next one.
export const noticeLine = <Msg>(h: Html.H<Msg>, text: string | null) =>
  h.p
    .class(styles.toast, text === null && styles.hidden)
    .attr("role", "status")
    .children(text ?? "");

const Message = UiSchema.TaggedEnum({ Shown: {}, Hidden: {} });

// For a plugin that runs commands itself: it passes each failure's line with how many there have been,
// and the line shows for as long as one of the shortcuts' does.
export const KeysNoticeView = Html.component({
  name: "KeysNotice",
  props: KeysNotice.props,
  model: Schema.Struct({ shown: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ shown: false }),
  update: {
    Shown: ($) => $.evolve({ shown: () => true }),
    Hidden: ($) => $.evolve({ shown: () => false }),
  },
  subscriptions: ({ props: { count } }) => [
    Subscription.make("notice", count, () =>
      Stream.concat(
        Stream.make(Message.Shown()),
        Stream.fromEffect(Effect.sleep(noticeFor).pipe(Effect.as(Message.Hidden()))),
      ),
    ),
  ],
  view: (h, { shown }) => noticeLine(h, shown ? h.props.text : null),
});
