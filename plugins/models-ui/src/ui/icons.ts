import type * as Html from "effect/ui/html/Html";
import styles from "./model-picker.module.css";

// Lucide's icons (ISC license), drawn in currentColor and hidden from assistive technology, since the text
// beside each one says what it is.
const shapes = {
  "chevron-down": ["m6 9 6 6 6-6"],
  search: ["m21 21-4.34-4.34", "M19 11a8 8 0 1 0-16 0 8 8 0 1 0 16 0z"],
} as const;

export type IconName = keyof typeof shapes;

export const icon = <Msg>(h: Html.H<Msg>, name: IconName) =>
  h.svg
    .class(styles.icon)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(shapes[name].map((d) => h.path.attr("d", d)));
