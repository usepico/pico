import type * as Html from "effect/ui/html/Html";
import type { Status } from "./runs.ts";
import styles from "./automation.module.css";

export type Mark = Status | "waiting" | "none";

export const words: Readonly<Record<Exclude<Mark, "none">, string>> = {
  running: "Running",
  waiting: "Waiting in line",
  succeeded: "Succeeded",
  failed: "Failed",
  interrupted: "Interrupted",
};

// Each state has its own shape, and only running and failed have a color too.
export const mark = <Msg>(h: Html.H<Msg>, status: Mark) =>
  h.span
    .class(styles.mark)
    .attrs({
      "data-status": status,
      ...(status === "none" ? {} : { role: "img", "aria-label": words[status] }),
    })
    .children(h.i);
