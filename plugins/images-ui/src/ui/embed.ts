import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ImageRef, imageEmbedType } from "@usepico/images/api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { Image } from "../api.ts";

const refOf = Schema.decodeUnknownOption(ImageRef);

export const ImageEmbed = Html.component({
  name: "ImageEmbed",
  props: EmbedView(imageEmbedType).props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { data, alt } = h.props;
    const image = Option.getOrUndefined(refOf(data));
    return image === undefined
      ? h.span.children(alt)
      : Image.render(h, {
          key: "image",
          props: { image, alt },
          fallback: () => h.span.children(alt),
        });
  },
});
