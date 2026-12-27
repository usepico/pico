import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Mount from "effect/ui/Mount";
import type { Line } from "@usepico/automation/api";
import styles from "../automation.module.css";
import { logged } from "../time.ts";
import { drawnOf, markedIndex, stepLines } from "./log.ts";
import {
  type Around,
  type H,
  linesOf,
  Message,
  type Model,
  type State,
  textOf,
} from "./message.ts";
import { LogScroll, type Scrolled } from "./scrolling.ts";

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

const more = (h: H, text: string, button: string, message: typeof Message.Type) =>
  h.span
    .class(styles.only)
    .children(
      text,
      h.button.class(styles.link).attr("type", "button").on("click", message).children(button),
    );

const notDrawn = (count: number, which: "earlier" | "newer") =>
  `${count} ${which} ${count === 1 ? "line is" : "lines are"} not drawn`;

export const logHead = (h: H, model: Model, around: Around) => {
  const all = stepLines(linesOf(around.lines), model.only);
  const { start, end } = drawnOf(all, model.anchor);
  const later = all.length - end;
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
        more(h, notDrawn(start, "earlier"), "Show earlier lines", Message.ShownEarlier()),
      later > 0 && more(h, notDrawn(later, "newer"), "Show newer lines", Message.ShownLater()),
      model.anchor !== null &&
        h.span
          .class(styles.only)
          .children(
            h.button
              .class(styles.link)
              .attr("type", "button")
              .on("click", Message.ShownNewest())
              .children("Follow the newest line"),
          ),
    );
};

const scrolled = (scroll: Scrolled) => {
  switch (scroll._tag) {
    case "Away":
      return Message.ScrolledAway({ first: scroll.first, last: scroll.last });
    case "End":
      return Message.ReachedEnd();
    case "Focused":
      return Message.FocusedLog({ seq: scroll.seq });
  }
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
      const marked = lines[markedIndex(lines, model.cursor)]?.seq ?? null;
      const drawn = drawnOf(lines, model.anchor);
      return h.ol
        .key("log")
        .class(styles.log)
        .attrs({
          tabindex: "0",
          "aria-label": "Log",
          "data-follow": model.anchor === null ? "true" : "false",
        })
        .onMount(LogScroll({ marked }).pipe(Mount.map(scrolled)))
        .on("pointerleave", Message.LeftPointer())
        .on("blur", Message.LeftPointer())
        .on(
          "keydown",
          (press) =>
            ["ArrowUp", "ArrowDown", "Home", "End"].includes(press.key)
              ? Message.KeyedLog({ key: press.key })
              : undefined,
          { preventDefault: true },
        )
        .children(
          lines.length === 0
            ? h.li
                .class(styles.muted)
                .children(model.only === null ? "Nothing logged." : "This step logged nothing.")
            : lines
                .slice(drawn.start, drawn.end)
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
