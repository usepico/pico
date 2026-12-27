import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import type { AutomationApi, Line } from "@usepico/automation/api";
import styles from "../automation.module.css";
import { placeOf } from "../open.ts";
import { nameOf, type Running } from "../runs.ts";
import type { Mark } from "../marks.ts";

export type State = NonNullable<typeof AutomationApi.actions.follow.output.Type>;

export const Cursor = Schema.NullOr(
  Schema.Struct({ time: Schema.Int, seq: Schema.NullOr(Schema.Int) }),
);
export const Anchor = Schema.NullOr(Schema.Struct({ first: Schema.Int, last: Schema.Int }));
export const Box = Schema.NullOr(Schema.Struct({ left: Schema.Finite, width: Schema.Finite }));

export const Message = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Int },
  PickedStep: { step: Schema.String },
  ShownEarlier: {},
  ShownLater: {},
  ShownNewest: {},
  ScrolledAway: { first: Schema.Int, last: Schema.Int },
  ReachedEnd: {},
  KeyedLog: { key: Schema.String },
  FocusedLog: { seq: Schema.Int },
  EnteredTimeline: {},
  MeasuredLane: { box: Box },
  PointedTimeline: { x: Schema.Finite },
  PointedLine: { seq: Schema.Int, at: Schema.Int },
  LeftPointer: {},
  OpenedExecution: { execution: Schema.String, beside: Schema.Boolean },
  OpenedAutomation: { beside: Schema.Boolean },
  PressedStop: {},
  Relented: {},
  Interrupted: { text: Schema.NullOr(Schema.String) },
  PressedAgain: {},
  GaveBack: { handover: Schema.String },
});

export const Pointed = Html.ref("Lane", "div");

export type H = Html.H<typeof Message.Type>;

export type Model = {
  readonly now: number;
  readonly only: string | null;
  readonly anchor: { readonly first: number; readonly last: number } | null;
  readonly cursor: { readonly time: number; readonly seq: number | null } | null;
  readonly lane: { readonly left: number; readonly width: number } | null;
  readonly sure: boolean;
  readonly stopFailed: string | null;
};

export interface Around {
  // Every running execution, which has a start time that a reference to it lacks.
  readonly running: ReadonlyArray<Running>;
  readonly lines: AsyncResult.AsyncResult<ReadonlyArray<Line>, string>;
  readonly connected: boolean;
  readonly registered: boolean;
}

export const textOf = (value: unknown) =>
  typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");

export const linesOf = (result: AsyncResult.AsyncResult<ReadonlyArray<Line>, unknown>) =>
  Option.getOrElse(AsyncResult.value(result), (): ReadonlyArray<Line> => []);

export const markOfState = ({ status, slots }: State): Exclude<Mark, "none"> =>
  status === "running" && slots.some(({ state }) => state === "waiting") ? "waiting" : status;

export const executionLink = (
  h: H,
  execution: {
    readonly id: string;
    readonly label: string | null;
    readonly automation: string;
    readonly started: number | null;
  },
  now: number,
) =>
  h.button
    .class(styles.link)
    .attr("type", "button")
    .on("click", (click) => {
      const where = placeOf(click);
      return where === undefined
        ? undefined
        : Message.OpenedExecution({ execution: execution.id, beside: where === "beside" });
    })
    .children(nameOf(execution, now));
