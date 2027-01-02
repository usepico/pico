import type * as Html from "effect/ui/html/Html";
import type { SessionId } from "@usepico/transcript/api";
import { type DraftImage, icon } from "@usepico/ui/client";
import styles from "../composer.module.css";
import { thumbnail } from "../device.ts";
import { ComposerMessage } from "../drafts.ts";

// The attached images of a field, each with the button that removes it.
export const imageStrip = (
  h: Html.H<typeof ComposerMessage.Type>,
  { session, images }: { readonly session: SessionId; readonly images: ReadonlyArray<DraftImage> },
) =>
  images.length > 0 &&
  h.ul
    .class(styles.images)
    .attr("aria-label", "Attached images")
    .children(
      ...images.map((image) =>
        h.li
          .key(image.id)
          .class(styles.attached)
          .children(
            thumbnail(h, session, image),
            h.button
              .class(styles.remove)
              .attr("type", "button")
              .attr("aria-label", `Remove ${image.name}`)
              .on("click", ComposerMessage.Removed({ id: image.id }))
              .children(icon(h, "x", styles.icon)),
          ),
      ),
    );
