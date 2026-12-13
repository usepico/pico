import type * as Duration from "effect/Duration";
import type { ModelRef } from "@pico/plugin-models/api";
import type { RunEnd } from "./entry.ts";
import type { CallPart, OpenRun } from "./fold.ts";
import { retryDelay, stallCap, stalledError } from "./retry.ts";

export type NextStep =
  | { readonly _tag: "End"; readonly end: RunEnd }
  | { readonly _tag: "Answer"; readonly call: CallPart }
  | {
      readonly _tag: "Call";
      readonly model: ModelRef;
      readonly after: Duration.Duration | undefined;
    };

const failed = (error: string): NextStep => ({ _tag: "End", end: { _tag: "Failed", error } });

export const nextStep = (model: ModelRef | undefined, run: OpenRun): NextStep => {
  if (model === undefined) return failed("session has no model");
  const { result } = run;
  if (result?._tag === "Reply") {
    const [call] = run.unanswered;
    if (call !== undefined) return { _tag: "Answer", call };
    if (!result.content.some((part) => part.type === "call"))
      return { _tag: "End", end: { _tag: "Done" } };
  }
  const error = result?._tag === "Error" ? result.error : undefined;
  if (error !== undefined && error._tag !== "Transient") return failed(error.message);
  if (run.stalls >= stallCap) return failed(stalledError);
  const after = error === undefined || run.resumed ? undefined : retryDelay(error, run.stalls);
  return { _tag: "Call", model, after };
};
