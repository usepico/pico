import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ImageRef } from "@usepico/images/api";
import { Image } from "@usepico/images-ui/api";
import { Row } from "../api.ts";
import { textLine } from "./row-list.ts";
import styles from "./user-row.module.css";

const Said = Schema.Struct({
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(ImageRef)),
});

const decodeSaid = Schema.decodeUnknownOption(Said);

const maxHeight = 320;

// How wide the image is drawn at its own size, or at maxHeight when it is taller.
const widthOf = ({ width, height }: ImageRef) =>
  Math.min(width, Math.ceil((maxHeight * width) / height));

export const User = Html.component({
  name: "UserRow",
  props: Schema.Struct({ row: Row }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const said = Option.getOrUndefined(decodeSaid(h.props.row.data));
    if (said === undefined) return textLine(h, h.props.row);
    const { text, images = [] } = said;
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
        (text !== "" || images.length === 0) && h.p.class(styles.bubble).children(text),
      );
  },
});
