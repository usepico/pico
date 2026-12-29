import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { KeysNotice } from "../api.ts";
import styles from "./keys.module.css";

export const noticeFor = "3 seconds";

export const noticeLine = <Msg>(h: Html.H<Msg>, text: string | null) =>
  h.p
    .class(styles.toast, text === null && styles.hidden)
    .attr("role", "status")
    .children(text ?? "");

export const KeysNoticeView = Html.component({
  name: "KeysNotice",
  props: KeysNotice.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => noticeLine(h, h.props.text),
});
