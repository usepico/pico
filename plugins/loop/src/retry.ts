import * as Duration from "effect/Duration";
import type { ModelError } from "@pico/plugin-models-next/api";

export const stallCap = 5;

export const stalledError = `no progress after ${stallCap} attempts`;

type Transient = Extract<ModelError, { readonly _tag: "Transient" }>;

export const retryDelay = (error: Transient, stalls: number): Duration.Duration =>
  error.after === undefined
    ? Duration.min(Duration.seconds(2 * 2 ** (stalls - 1)), Duration.seconds(30))
    : Duration.millis(error.after);
