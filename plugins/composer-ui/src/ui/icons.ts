import type * as Html from "effect/ui/html/Html";
import styles from "./composer.module.css";

// Lucide's icons (ISC license), drawn in currentColor and hidden from assistive technology, since the text
// beside each one says what it is.
const shapes = {
  "arrow-up": ["m5 12 7-7 7 7", "M12 19V5"],
  stop: ["M7.5 7.5h9v9h-9z"],
  plus: ["M5 12h14", "M12 5v14"],
  x: ["M18 6 6 18", "m6 6 12 12"],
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
