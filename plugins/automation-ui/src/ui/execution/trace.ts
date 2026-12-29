import type { Step } from "@usepico/automation/api";
import styles from "../automation.module.css";
import { mark, words } from "../marks.ts";
import { shortName } from "../names.ts";
import { placeOf } from "../open.ts";
import { nameOf } from "../runs.ts";
import { icon } from "@usepico/ui/client";
import { length, logged } from "../time.ts";
import { type H, Message, type Model, Pointed, type State } from "./message.ts";
import { scaleOf, type Scale, ticksOf } from "./scale.ts";

const waitFor = "wait for slot ";
const isWait = ({ name }: Pick<Step, "name">) => name.startsWith(waitFor);

// What a page reads of the execution's steps: a row for each step with its attempts, and for each child.
interface Bar {
  readonly status: Step["status"];
  readonly started: number;
  readonly ended: number;
}

interface TraceRow {
  readonly key: string;
  readonly name: string;
  readonly child: Summaryish | null;
  readonly bars: ReadonlyArray<Bar>;
  readonly wait: boolean;
  readonly started: number;
}

type Summaryish = State["children"][number];

const end = (ended: number | null, now: number) => Math.min(ended ?? now, now);

const rowsOf = (state: State, now: number): ReadonlyArray<TraceRow> => {
  const byName = new Map<string, Array<Step>>();
  for (const step of state.steps) byName.set(step.name, [...(byName.get(step.name) ?? []), step]);
  const steps = [...byName].map(([name, attempts]): TraceRow => {
    const [first] = attempts;
    return {
      key: `step ${name}`,
      name,
      child: null,
      wait: isWait({ name }),
      started: first?.started ?? 0,
      bars: attempts.map(({ status, started, ended }) => ({
        status,
        started,
        ended: end(ended, now),
      })),
    };
  });
  const children = state.children.map((child): TraceRow => ({
    key: `child ${child.id}`,
    name: shortName(child.automation),
    child,
    wait: false,
    started: child.started,
    bars: [{ status: child.status, started: child.started, ended: end(child.ended, now) }],
  }));
  return [...steps, ...children].sort((a, b) => a.started - b.started);
};

export const scaleFor = (state: State, now: number) =>
  scaleOf(
    state.started,
    state.ended ?? now,
    rowsOf(state, now)
      .filter(({ wait }) => !wait)
      .flatMap(({ bars }) => bars.map(({ started, ended }) => [started, ended] as const)),
  );

const traceRow = (h: H, row: TraceRow, scale: Scale, only: string | null, now: number) => {
  const last = row.bars.at(-1);
  const status = row.wait && last?.status === "running" ? "waiting" : (last?.status ?? "succeeded");
  const total = length(row.bars.reduce((sum, { started, ended }) => sum + ended - started, 0));
  const attempts = row.bars.length > 1 ? `${row.bars.length} attempts` : null;
  const { child } = row;
  const first = row.bars[0];
  const x0 = scale.at(first?.started ?? 0);
  const x1 = scale.at(last?.ended ?? 0);
  // The time of the row stands beside its bar where there is room, and in the name column where there is none.
  const room = x1 < 82 ? "right" : x0 > 22 ? "left" : "none";
  return h.button
    .key(row.key)
    .class(styles.span)
    .attrs(
      child === null
        ? {
            type: "button",
            "aria-pressed": only === row.name ? "true" : "false",
            "aria-label": `${row.name}, ${words[status]}, ${attempts === null ? total : `${attempts}, ${total}`}`,
          }
        : { type: "button", title: `Open ${nameOf(child, now)}` },
    )
    .on("click", (click) => {
      if (child === null) return Message.PickedStep({ step: row.name });
      const where = placeOf(click);
      return where === undefined
        ? undefined
        : Message.OpenedExecution({ execution: child.id, beside: where === "beside" });
    })
    .children(
      h.span.class(styles.who).children(
        mark(h, status),
        h.span
          .class(styles.name)
          .children(row.name, child !== null && h.small.children(` ${nameOf(child, now)}`)),
        child !== null && icon(h, "arrow-up-right", styles.icon),
        attempts !== null && h.span.class(styles.attempts).children(`×${row.bars.length}`),
        h.span
          .class(styles.times)
          .attrs(room === "none" ? { "data-always": "" } : {})
          .children(total),
      ),
      h.span.class(styles.lane).children(
        row.bars.map((bar, nth) => {
          const from = scale.at(bar.started);
          const to = scale.at(bar.ended);
          return h.i
            .key(String(nth))
            .attrs({
              "data-status": bar.status,
              ...(row.wait ? { "data-wait": "" } : {}),
              ...(child === null ? {} : { "data-child": "" }),
            })
            .style({
              left: `min(${from.toFixed(2)}%, 100% - 3px)`,
              width: `${(to - from).toFixed(2)}%`,
            });
        }),
        room !== "none" &&
          h.em
            .key("total")
            .attr("aria-hidden", "true")
            .style(
              room === "right"
                ? { left: `calc(${x1.toFixed(2)}% + 6px)` }
                : { right: `calc(${(100 - x0).toFixed(2)}% + 6px)` },
            )
            .children(total),
      ),
    );
};

export const traceView = (h: H, state: State, model: Model) => {
  const { now } = model;
  const rows = rowsOf(state, now);
  const scale = scaleFor(state, now);
  const marks = scale.parts.filter(({ cut }) => cut);
  return h.section
    .key("trace")
    .class(styles.trace)
    .attr("aria-label", "Steps over time")
    .children(
      h.div.class(styles.traceTop).children(
        h.span.children("Steps"),
        h.div
          .class(styles.ticks)
          .attr("aria-hidden", "true")
          .children(
            ticksOf(scale, model.lane?.width ?? 400).map((tick) =>
              h.span
                .key(`${tick.cut ? "cut" : "at"} ${tick.text} ${tick.x.toFixed(1)}`)
                .class(tick.cut && styles.cutTick)
                .style({ left: `${tick.x.toFixed(2)}%` })
                .children(tick.text),
            ),
            model.cursor !== null &&
              h.span
                .key("chip")
                .class(styles.chip)
                .style({
                  left: `${Math.min(96, Math.max(4, scale.at(model.cursor.time))).toFixed(2)}%`,
                })
                .children(logged(model.cursor.time - state.started)),
          ),
      ),
      h.div
        .class(styles.rows)
        .on("pointerenter", Message.EnteredTimeline())
        .on("pointerleave", Message.LeftPointer())
        .on("pointermove", ({ x }) => Message.PointedTimeline({ x }))
        .children(
          h.div
            .ref(Pointed)
            .class(styles.underLanes)
            .attr("aria-hidden", "true")
            .children(
              marks.map((part) =>
                h.i
                  .key(`cut ${part.a}`)
                  .class(styles.still)
                  .style({
                    left: `${part.x.toFixed(2)}%`,
                    width: `${(part.y - part.x).toFixed(2)}%`,
                  }),
              ),
              model.cursor !== null &&
                h.i
                  .key("cursor")
                  .class(styles.cursor)
                  .style({ left: `${scale.at(model.cursor.time).toFixed(2)}%` }),
            ),
          rows.map((row) => traceRow(h, row, scale, model.only, now)),
        ),
    );
};
