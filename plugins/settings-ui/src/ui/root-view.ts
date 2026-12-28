import type { Asks, Base, H } from "./state.ts";
import styles from "./settings.module.css";

// The element of a page. Cmd or Ctrl+S saves the page that has the focus, and Escape closes the review.
export const rootView = <Msg>(h: H<Msg>, ask: Asks<Msg>, model: Base) =>
  h.div
    .class(styles.root)
    .attrs({ "data-settings-ui": model.id, tabindex: "-1" })
    .on(
      "keydown",
      (press) => {
        if ((press.meta || press.ctrl) && press.key.toLowerCase() === "s") return ask.PressedSave();
        if (press.key === "Escape" && model.review) return ask.ToggledReview();
        return undefined;
      },
      { preventDefault: true },
    );
