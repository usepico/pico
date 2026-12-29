import type * as Html from "effect/ui/html/Html";
import styles from "./ui/files.module.css";

const paths = {
  folder:
    "M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.6 3.9A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4",
  up: "m18 15-6-6-6 6",
  down: "m6 9 6 6 6-6",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  gone: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z m10 18-4.3-4.3 M8.5 8.5l5 5 M13.5 8.5l-5 5",
} as const;

export type IconName = keyof typeof paths;

export const icon = <Msg>(h: Html.H<Msg>, name: IconName, extra?: string) =>
  h.svg
    .class(styles.icon, extra)
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attr("d", paths[name]));
