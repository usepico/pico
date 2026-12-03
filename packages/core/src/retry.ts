import * as Duration from "effect/Duration";
import type { ModelError } from "@pico/plugin-api";

const stallCap = 5;

export type Retry =
  | { readonly _tag: "Now" }
  | { readonly _tag: "After"; readonly delay: Duration.Duration }
  | { readonly _tag: "Stop"; readonly error: string };

const stalled = { _tag: "Stop", error: `no progress after ${stallCap} attempts` } as const;

export const stalledAt = (stalls: number): typeof stalled | undefined =>
  stalls >= stallCap ? stalled : undefined;

export const retryOf = (error: ModelError, changed: boolean, stalls: number): Retry => {
  if (changed) return stalls >= stallCap ? stalled : { _tag: "Now" };
  if (error._tag !== "Transient") return { _tag: "Stop", error: error.message };
  if (stalls >= stallCap) return stalled;
  return {
    _tag: "After",
    delay:
      error.after === undefined
        ? Duration.min(Duration.seconds(2 * 2 ** (stalls - 1)), Duration.seconds(30))
        : Duration.millis(error.after),
  };
};
