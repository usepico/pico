import { FileViewer } from "../viewer.ts";
import styles from "./files.module.css";

const lineHeight = 20;
const inset = 2;

export const TextView = FileViewer.text((h, { text, line, anchor }) => {
  const count = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  return h.div
    .class(styles.code)
    .children(
      h.pre
        .class(styles.gutter)
        .attr("aria-hidden", "true")
        .children(Array.from({ length: count }, (_, at) => at + 1).join("\n")),
      h.pre.class(styles.text).children(text),
      line !== undefined &&
        h.div
          .ref(anchor)
          .class(styles.mark)
          .attr("data-lines", `${line.from}-${line.to}`)
          .style({
            top: `${inset + (line.from - 1) * lineHeight}px`,
            height: `${(line.to - line.from + 1) * lineHeight}px`,
          }),
    );
});
