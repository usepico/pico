import styles from "../automation.module.css";
import { mark, type Mark, words } from "../marks.ts";
import { placeOf } from "../open.ts";
import { startedOfRef, titleOf } from "../runs.ts";
import { icon } from "@usepico/ui/client";
import { length, when } from "../time.ts";
import {
  type Around,
  executionLink,
  type H,
  Message,
  type Model,
  type State,
  textOf,
} from "./message.ts";

export const header = (
  h: H,
  state: State,
  status: Exclude<Mark, "none">,
  model: Model,
  around: Around,
) => {
  const { now } = model;
  const parent = state.startedBy;
  return [
    h.header
      .key("header")
      .class(styles.title)
      .children(
        h.div.children(h.h2.children(titleOf(state, now))),
        h.div.class(styles.acts).children(
          state.status === "running"
            ? h.button
                .class(styles.button, model.sure && styles.sure)
                .attrs({ type: "button", "aria-disabled": around.connected ? "false" : "true" })
                .on("click", Message.PressedStop())
                .children(
                  icon(h, "square", styles.icon),
                  model.sure ? "Press again to stop" : "Stop",
                )
            : around.registered &&
                h.button
                  .class(styles.button)
                  .attrs({ type: "button", "aria-disabled": around.connected ? "false" : "true" })
                  .on("click", Message.PressedAgain())
                  .children(icon(h, "rotate-ccw", styles.icon), "Start again"),
        ),
      ),
    h.p
      .key("stop")
      .class(model.stopFailed === null ? styles.hidden : styles.problem)
      .attr("role", "alert")
      .children(model.stopFailed ?? ""),
    h.div
      .key("meta")
      .class(styles.meta)
      .children(
        h.span.children(mark(h, status), h.b.children(words[status])),
        h.span.children(length((state.ended ?? now) - state.started)),
        h.span.children(when(state.started, now)),
        h.span.children(
          h.button
            .class(styles.link)
            .attr("type", "button")
            .on("click", (click) => {
              const where = placeOf(click);
              return where === undefined
                ? undefined
                : Message.OpenedAutomation({ beside: where === "beside" });
            })
            .children(state.automation),
        ),
        parent !== null &&
          h.span.children(
            "started by ",
            executionLink(h, { ...parent, started: startedOfRef(parent, around.running) }, now),
          ),
        parent === null &&
          state.id.startsWith(`${state.automation}@`) &&
          h.span.children("on schedule"),
      ),
  ];
};

export const callout = (
  h: H,
  state: State,
  status: Exclude<Mark, "none">,
  now: number,
  around: Around,
) => {
  // A step that failed and then succeeded on a later attempt is not what failed.
  const failedStep = state.steps.findLast(
    ({ name, attempt, status: each }) =>
      each === "failed" &&
      !state.steps.some((other) => other.name === name && other.attempt > attempt),
  );
  const failedChild = state.children.find(({ status: each }) => each === "failed");
  const waiting = state.slots.find(({ state: each }) => each === "waiting");
  const ahead =
    waiting === undefined
      ? []
      : (state.holders.find(({ group }) => group === waiting.group)?.executions ?? []).filter(
          ({ id }) => id !== state.id,
        );
  const [first, ...others] = ahead;
  if (status === "failed")
    return h.div
      .key("call")
      .class(styles.call, styles.callFailed)
      .attr("role", "status")
      .children(
        mark(h, "failed"),
        h.div.children(
          h.p.class(styles.errorText).children(textOf(state.error)),
          failedStep !== undefined &&
            h.small.children(
              `At the step “${failedStep.name}”${failedStep.attempt > 1 ? `, after ${failedStep.attempt} attempts` : ""}`,
            ),
          failedChild !== undefined &&
            h.small.children("In the execution it started, ", executionLink(h, failedChild, now)),
        ),
      );
  if (status === "interrupted")
    return h.div
      .key("call")
      .class(styles.call)
      .attr("role", "status")
      .children(
        mark(h, "interrupted"),
        h.div.children(
          h.p.children("Stopped. It does not go on, and Start again makes a new one."),
        ),
      );
  if (waiting !== undefined)
    return h.div
      .key("call")
      .class(styles.call)
      .children(
        mark(h, "waiting"),
        h.div.children(
          h.p.children(
            `In line for the slot of ${waiting.group}, for ${length(now - waiting.since)}.`,
          ),
          first !== undefined &&
            h.small.children(
              "Now in it: ",
              executionLink(h, { ...first, started: startedOfRef(first, around.running) }, now),
              others.length > 0 && ` and ${others.length} more`,
            ),
        ),
      );
  return null;
};
