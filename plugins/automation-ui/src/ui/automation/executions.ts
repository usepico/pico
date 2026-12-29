import type { Summary } from "@usepico/automation/api";
import styles from "../automation.module.css";
import { mark, words } from "../marks.ts";
import {
  barsOf,
  doingText,
  isScheduled,
  markOf,
  median,
  nameOf,
  type Overview,
  type Row,
  rowsOf,
  took,
} from "../runs.ts";
import { icon } from "@usepico/ui/client";
import type { Shown } from "../shown.ts";
import { length, when } from "../time.ts";
import { BarRef, clicked, type H, Message, why } from "./message.ts";
import * as Option from "effect/Option";

export const executionsView = (
  h: H,
  executions: ReadonlyArray<Summary>,
  overview: Option.Option<Overview>,
  model: {
    readonly now: number;
    readonly opened: ReadonlyArray<string>;
    readonly shown: Shown;
    readonly pointed: string | null;
    readonly reach: string | null;
  },
) => {
  const { now } = model;
  const doing = new Map(
    Option.match(overview, { onNone: () => [], onSome: ({ running }) => running }).map(
      (execution) => [execution.id, execution] as const,
    ),
  );
  const bars = barsOf(executions, now);
  const reach =
    model.reach !== null && bars.some(({ execution }) => execution.id === model.reach)
      ? model.reach
      : bars.at(-1)?.execution.id;
  const pointed = executions.find(({ id }) => id === model.pointed);
  const failed = executions.filter(({ status }) => status === "failed").length;
  const usual = median(
    executions.filter(({ status }) => status === "succeeded").map((each) => took(each, now)),
  );
  const ids = bars.map(({ execution }) => execution.id);
  return [
    h.div
      .key("pulse")
      .class(styles.pulse)
      .attrs({ role: "group", "aria-label": "The newest executions, oldest first" })
      .on("pointerleave", Message.Pointed({ execution: null }))
      .children(
        bars.map(({ execution, height }, nth) => {
          const state = markOf({
            status: execution.status,
            doing: doing.get(execution.id)?.doing ?? null,
          });
          return h.button
            .key(execution.id)
            .ref(BarRef.at(execution.id))
            .class(styles.bar)
            .attrs({
              type: "button",
              "data-status": state,
              tabindex: execution.id === reach ? "0" : "-1",
              "aria-label": `${nameOf(execution, now)}, ${words[state]}${why(execution)}, ${length(took(execution, now))}`,
              ...(model.shown.executions.includes(execution.id) ? { "aria-current": "true" } : {}),
            })
            .style({ "--tall": `${height}%` })
            .on("click", clicked(execution.id))
            .on("pointerenter", Message.Pointed({ execution: execution.id }))
            .on("focus", () => Message.Focused({ execution: execution.id }))
            .on(
              "keydown",
              (press) => {
                const to = {
                  ArrowLeft: ids[nth - 1],
                  ArrowRight: ids[nth + 1],
                  Home: ids[0],
                  End: ids.at(-1),
                }[press.key];
                return to === undefined ? undefined : Message.Moved({ to });
              },
              { preventDefault: false },
            );
        }),
      ),
    h.p
      .class(styles.says)
      .children(
        pointed === undefined
          ? [
              h.span.children(
                `Last ${executions.length}: ${failed === 0 ? "none failed" : `${failed} failed`}`,
              ),
              usual > 0 && h.span.children(`Usually ${length(usual)}`),
            ]
          : [
              h.span.children(
                h.b.children(nameOf(pointed, now)),
                `, ${words[markOf({ status: pointed.status, doing: null })].toLowerCase()}${why(pointed)}`,
              ),
              h.span.children(`${length(took(pointed, now))}, ${when(pointed.started, now)}`),
            ],
      ),
    executions.length === 0
      ? h.p.class(styles.muted).children("No execution yet.")
      : h.ol
          .class(styles.list)
          .children(
            keyedRows(executions).map(({ row, key }) => rowView(h, row, key, doing, model)),
          ),
  ];
};

// A line is known by the execution below it that is not in a line, or by "last" when none is, which stays
// while the line grows or shrinks at either end, or a new execution comes above it.
const keyedRows = (executions: ReadonlyArray<Summary>) => {
  const rows = rowsOf(executions);
  let below = "last";
  const keys = rows.toReversed().map((row) => {
    if (row._tag === "One") {
      below = row.execution.id;
      return row.execution.id;
    }
    return `fold-above-${below}`;
  });
  return rows.map((row, nth) => ({ row, key: keys[rows.length - 1 - nth] ?? "" }));
};

const rowView = (
  h: H,
  row: Row,
  key: string,
  doing: ReadonlyMap<string, Overview["running"][number]>,
  {
    now,
    opened,
    shown,
  }: { readonly now: number; readonly opened: ReadonlyArray<string>; readonly shown: Shown },
) => {
  if (row._tag === "One") {
    const { execution } = row;
    const live = doing.get(execution.id);
    const state = markOf({ status: execution.status, doing: live?.doing ?? null });
    return h.li.key(key).children(
      h.button
        .class(styles.exec)
        .attrs({
          type: "button",
          ...(shown.executions.includes(execution.id) ? { "aria-current": "true" } : {}),
        })
        .on("click", clicked(execution.id))
        .children(
          mark(h, state),
          h.span
            .class(styles.both)
            .children(
              h.span.class(styles.name).children(nameOf(execution, now)),
              execution.errorLine !== null &&
                h.span.class(styles.why, styles.failure).children(execution.errorLine),
              live !== undefined && h.span.class(styles.why).children(doingText(live.doing)),
            ),
          h.span
            .class(styles.twoTimes)
            .children(
              h.time.class(styles.took).children(length(took(execution, now))),
              h.time
                .class(styles.when)
                .children(
                  isScheduled(execution) && execution.label === null
                    ? ""
                    : when(execution.started, now),
                ),
            ),
        ),
    );
  }
  const { executions } = row;
  const ids = executions.map(({ id }) => id);
  const open = ids.some((id) => opened.includes(id));
  const oldest = executions.at(-1);
  return h.li.key(key).children(
    h.button
      .class(styles.exec, styles.quiet)
      .attrs({ type: "button", "aria-expanded": open ? "true" : "false" })
      .on("click", Message.ToggledFold({ executions: ids }))
      .children(
        h.span.class(styles.mark, styles.chevron).children(icon(h, "chevron-right", styles.icon)),
        h.span
          .class(styles.both)
          .children(
            h.span.class(styles.name).children(`${executions.length} succeeded on schedule`),
          ),
        h.span
          .class(styles.twoTimes)
          .children(
            h.time
              .class(styles.took)
              .children(`~${length(median(executions.map((each) => took(each, now))))}`),
            h.time
              .class(styles.when)
              .children(oldest === undefined ? "" : `since ${when(oldest.started, now)}`),
          ),
      ),
    open &&
      h.div.class(styles.quietList).children(
        executions.map((execution) =>
          h.button
            .key(execution.id)
            .attrs({
              type: "button",
              ...(shown.executions.includes(execution.id) ? { "aria-current": "true" } : {}),
            })
            .on("click", clicked(execution.id))
            .children(
              h.span.children(when(execution.started, now)),
              h.span.children(length(took(execution, now))),
            ),
        ),
      ),
  );
};
