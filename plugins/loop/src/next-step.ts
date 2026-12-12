import type * as Duration from "effect/Duration";
import type { ModelRef } from "@pico/plugin-models-next/api";
import type { RunEnd } from "./entry.ts";
import type { OpenRun } from "./fold.ts";
import { retryDelay, stallCap, stalledError } from "./retry.ts";

export type NextStep =
  | { readonly _tag: "End"; readonly end: RunEnd }
  | {
      readonly _tag: "Call";
      readonly model: ModelRef;
      readonly after: Duration.Duration | undefined;
    };

const failed = (error: string): NextStep => ({ _tag: "End", end: { _tag: "Failed", error } });

export const nextStep = (model: ModelRef | undefined, run: OpenRun): NextStep => {
  if (model === undefined) return failed("session has no model");
  const { result } = run;
  if (result?._tag === "Reply")
    return result.content.some((part) => part.type === "call")
      ? failed("no tools were offered")
      : { _tag: "End", end: { _tag: "Done" } };
  const error = result?.error;
  if (error !== undefined && error._tag !== "Transient") return failed(error.message);
  if (run.stalls >= stallCap) return failed(stalledError);
  const after = error === undefined || run.resumed ? undefined : retryDelay(error, run.stalls);
  return { _tag: "Call", model, after };
};
