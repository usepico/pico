import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Line } from "@usepico/automation/api";
import styles from "../automation.module.css";
import { logged } from "../time.ts";
import { indexAt, startOf, stepLines } from "./log.ts";
import {
  type Around,
  type H,
  linesOf,
  Message,
  type Model,
  type State,
  textOf,
} from "./message.ts";
import { LogScroll } from "./scrolling.ts";

const logRow = (h: H, line: Line, marked: boolean, step: boolean, started: number) =>
  h.li
    .key(String(line.seq))
    .class(marked && styles.marked)
    .attrs({ "data-seq": String(line.seq), "data-level": line.level })
    .on("pointerenter", Message.PointedLine({ seq: line.seq, at: line.at }))
    .children(
      h.time.children(logged(line.at - started)),
      h.span.children(line.text),
      step && line.step !== null && h.em.children(line.step),
    );

export const logHead = (h: H, model: Model, around: Around) => {
  const lines = stepLines(linesOf(around.lines), model.only);
  const start = startOf(lines, model.from);
  return h.div
    .key("log head")
    .class(styles.logHead)
    .children(
      h.h3.children("Log"),
      model.only !== null &&
        h.span.class(styles.only).children(
          model.only,
          h.button
            .class(styles.link)
            .attr("type", "button")
            .on("click", Message.PickedStep({ step: model.only }))
            .children("Show the whole log"),
        ),
      start > 0 &&
        h.span
          .class(styles.only)
          .children(
            `${start} earlier ${start === 1 ? "line is" : "lines are"} not drawn`,
            h.button
              .class(styles.link)
              .attr("type", "button")
              .on("click", Message.ShownEarlier())
              .children("Show earlier lines"),
          ),
    );
};

export const logView = (h: H, state: State, model: Model, around: Around) =>
  AsyncResult.match(around.lines, {
    onInitial: () => h.p.key("log").class(styles.muted).children("Nothing logged yet."),
    onFailure: () =>
      h.p
        .key("log")
        .class(styles.alert)
        .attr("role", "alert")
        .children("The log could not be read."),
    onSuccess: ({ value }) => {
      const lines = stepLines(value, model.only);
      const { cursor } = model;
      const marked =
        cursor === null ? null : (cursor.seq ?? lines[indexAt(lines, cursor.time)]?.seq ?? null);
      return h.ol
        .key("log")
        .class(styles.log)
        .attrs({ tabindex: "0", "aria-label": "Log" })
        .onMount(LogScroll({ marked }))
        .on("pointerleave", Message.LeftPointer())
        .children(
          lines.length === 0
            ? h.li
                .class(styles.muted)
                .children(model.only === null ? "Nothing logged." : "This step logged nothing.")
            : lines
                .slice(startOf(lines, model.from))
                .map((line) =>
                  h.lazy(logRow, line, line.seq === marked, model.only === null, state.started),
                ),
        );
    },
  });

export const factsView = (h: H, state: State, model: Model) => {
  const picked =
    model.only === null ? undefined : state.steps.findLast(({ name }) => name === model.only);
  return h.div
    .key("facts")
    .class(styles.facts)
    .children(
      h.section.children(h.h3.children("Payload"), h.pre.children(textOf(state.payload))),
      picked !== undefined
        ? h.section.children(
            h.h3.children(`Result of “${picked.name}”`),
            h.pre.children(textOf(picked.status === "failed" ? picked.error : picked.result)),
          )
        : state.status === "succeeded" &&
            h.section.children(h.h3.children("Result"), h.pre.children(textOf(state.result))),
    );
};
