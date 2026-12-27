import type * as Html from "effect/ui/html/Html";
import styles from "./automation.module.css";

// Lucide's icons (ISC license), drawn in currentColor and hidden from assistive technology, since the text
// beside each one says what it is.
const shapes = {
  "chevron-right": ["m9 18 6-6-6-6"],
  clock: ["M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z", "M12 6v6l4 2"],
  play: ["M6 3 20 12 6 21z"],
  square: ["M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"],
  "rotate-ccw": ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"],
  "arrow-up-right": ["M7 7h10v10", "M7 17 17 7"],
  zap: [
    "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",
  ],
} as const;

export type IconName = keyof typeof shapes;

export const icon = <Msg>(h: Html.H<Msg>, name: IconName) =>
  h.svg
    .class(styles.icon)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(shapes[name].map((d) => h.path.key(d).attr("d", d)));
