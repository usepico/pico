import { languageOf } from "@usepico/highlight";
import { FileViewer } from "../viewer.ts";
import styles from "./files.module.css";
import { Paint } from "./paint.ts";

const lineHeight = 20;
const inset = 2;

const numbers = (first: number, lines: number) =>
  Array.from({ length: lines }, (_, at) => first + at).join("\n");

export const TextView = FileViewer.text(
  (h, { file, text, line, anchor, tail }) => {
    if (tail !== undefined)
      return h.div
        .class(styles.tail)
        .attr("data-testid", "files-ui/tail")
        .children(
          tail.blocks.map((block) =>
            h.div
              .key(String(block.offset))
              .class(styles.block)
              .children(
                h.pre
                  .class(styles.gutter)
                  .attr("aria-hidden", "true")
                  .attr("data-testid", "files-ui/gutter")
                  .style({
                    minWidth: `max(64px, ${tail.digits}ch)`,
                    ...(block.first === null ? { height: `${block.lines * lineHeight}px` } : {}),
                  })
                  .children(block.first === null ? "" : numbers(block.first, block.lines)),
                h.pre.class(styles.text).attr("data-testid", "files-ui/text").children(block.text),
              ),
          ),
        );
    const count = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
    const lang = languageOf(file.path);
    const pre = h.pre
      .key(lang ?? "")
      .class(styles.text)
      .attr("data-testid", "files-ui/text");
    return h.div.class(styles.code).children(
      h.pre
        .class(styles.gutter)
        .attr("aria-hidden", "true")
        .attr("data-testid", "files-ui/gutter")
        .children(Array.from({ length: count }, (_, at) => at + 1).join("\n")),
      (lang === undefined ? pre : pre.onMount(Paint({ lang, text }))).children(text),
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
  },
  { tail: true },
);
