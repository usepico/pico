import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { icon } from "@usepico/ui/client";
import { AttachButton, AttachEvent, SendButton, SendEvent } from "../../api.ts";
import styles from "../composer.module.css";

type Props = typeof SendButton.props.Type;

export const sendMarkup = <Msg>(h: Html.H<Msg>, props: Props, pressed: Msg) =>
  h.button
    .class(styles.send)
    .attrs({
      type: props.state === "Send" ? "submit" : "button",
      disabled: props.disabled && props.state === "Send" ? "" : undefined,
      "aria-disabled": props.disabled && props.state !== "Send" ? "true" : undefined,
      "aria-describedby": props.describedBy,
      "data-stop": props.state === "Send" ? undefined : "",
    })
    .on("click", pressed)
    .children(
      icon(h, props.state === "Send" ? "arrow-up" : "stop", styles.icon),
      h.span.class(styles.hidden).children(props.state),
    );

export const attachMarkup = <Msg>(
  h: Html.H<Msg>,
  accept: string,
  chosen: (files: ReadonlyArray<File>) => Msg,
) =>
  h.label
    .class(styles.attach)
    .attr("title", "Attach images")
    .children(
      icon(h, "plus", styles.icon),
      h.input
        .class(styles.hidden)
        .attrs({ type: "file", accept, multiple: "", "aria-label": "Attach images" })
        .value("")
        .on("change", ({ files }) => chosen(files)),
    );

export const SendButtonView = Html.component({
  name: "SendButton",
  props: SendButton.props,
  model: Schema.Struct({}),
  message: SendEvent,
  events: SendEvent,
}).make({
  init: () => ({}),
  update: { Pressed: ($) => $.emit(SendEvent.Pressed()) },
  view: (h) => sendMarkup(h, h.props, SendEvent.Pressed()),
});

export const AttachButtonView = Html.component({
  name: "AttachButton",
  props: AttachButton.props,
  model: Schema.Struct({}),
  message: AttachEvent,
  events: AttachEvent,
}).make({
  init: () => ({}),
  update: { Chosen: ($, { files }) => $.emit(AttachEvent.Chosen({ files })) },
  view: (h) => attachMarkup(h, h.props.accept, (files) => AttachEvent.Chosen({ files })),
});
