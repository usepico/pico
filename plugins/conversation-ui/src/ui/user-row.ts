import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ImageRef } from "@usepico/images/api";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Composer, MessageText } from "@usepico/composer-ui/api";
import { Image } from "@usepico/images-ui/api";
import { RowView, rowTypes } from "../api.ts";
import { SlotOf } from "./rows/slot.ts";
import { textLine } from "./row-list.ts";
import styles from "./user-row.module.css";

const Said = Schema.Struct({
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(ImageRef)),
});

const decodeSaid = Schema.decodeUnknownOption(Said);

const maxHeight = 320;

const widthOf = ({ width, height }: ImageRef) => Math.min(width, (maxHeight * width) / height);

export const User = Html.component({
  name: "UserRow",
  props: RowView(rowTypes.user).props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    slot: { query: SlotOf, args: ({ props }) => ({ session: props.session }) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const said = Option.getOrUndefined(decodeSaid(h.props.row.data));
    if (said === undefined) return textLine(h, h.props.row);
    const { text, images = [] } = said;
    const held = Option.getOrNull(AsyncResult.value(h.queries.slot));
    if (held !== null && held.from === h.props.row.seqs[0])
      return h.div
        .class(styles.user)
        .attrs({ "aria-label": "User", "data-slot": "" })
        .children(
          h.strong.class(styles.hidden).children("User"),
          Composer.render(h, {
            key: "slot",
            props: { session: h.props.session, edit: { place: held.place } },
            fallback: () => h.p.children(text),
          }),
        );
    return h.div
      .class(styles.user)
      .attr("aria-label", "User")
      .children(
        h.strong.class(styles.hidden).children("User"),
        images.length > 0 &&
          h.div.class(styles.images).children(
            ...images.map((image, index) =>
              h.div
                .class(styles.image)
                .style({ "--image-width": `${widthOf(image)}px` })
                .children(
                  Image.render(h, {
                    key: `image ${index}`,
                    props: { image, alt: "Attached image" },
                    fallback: () =>
                      h.p.class(styles.missing).children("The image is not available"),
                  }),
                ),
            ),
          ),
        (text !== "" || images.length === 0) &&
          h.p
            .class(styles.bubble)
            .attr("data-testid", "conversation-ui/user-bubble")
            .children(
              MessageText.render(h, {
                key: "text",
                props: { text },
                fallback: () => h.span.children(text),
              }),
            ),
      );
  },
});
