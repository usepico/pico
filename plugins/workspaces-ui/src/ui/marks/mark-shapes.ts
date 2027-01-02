import type * as Html from "effect/ui/html/Html";
import type { Mark } from "@usepico/unread/api";
import styles from "../tree.module.css";

export const markWords: Record<Mark, string> = {
  "needs you": "Needs you",
  paused: "Paused",
  running: "Running",
  failed: "Failed",
  unread: "Unread",
};

export const shapeOf = <Msg>(h: Html.H<Msg>, mark: Mark) =>
  mark === "needs you" ? h.span.class(styles.asks).children("?") : h.span.class(styles[mark]);
