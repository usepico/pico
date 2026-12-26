// Where pico is killed while a session's execution goes from start to report.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { automation } from "@usepico/automation";
import { jobs } from "@usepico/jobs";
import { around, type Options } from "./pico.ts";

export const KillPoint = Schema.Literals([
  "before the execution starts",
  "before the job starts",
  "before the execution is waited for",
  "while the execution runs",
  "before the job ends",
  "after the job ended",
]);
export type KillPoint = typeof KillPoint.Type;

export const kill = Effect.andThen(
  Effect.sync(() => process.kill(process.pid, "SIGKILL")),
  Effect.never,
);

const before = () => kill;
const after = (run: Effect.Effect<unknown, unknown>) => Effect.andThen(run, kill);

export const killedAt = (point: KillPoint): Options => {
  switch (point) {
    case "before the execution starts":
      return { automation: around(automation, "start", before) };
    case "before the job starts":
      return { automation: around(automation, "start", after) };
    case "before the execution is waited for":
      return { jobs: around(jobs, "start", after) };
    case "while the execution runs":
      return {};
    case "before the job ends":
      return { jobs: around(jobs, "finish", before) };
    case "after the job ended":
      return { jobs: around(jobs, "finish", after) };
  }
};
