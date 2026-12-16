import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type StopReason = "caller" | "timeout" | "parent" | "shutdown";

const Read = Context.Reference<() => StopReason | undefined>("@usepico/kernel-api/CallStop", {
  defaultValue: () => () => undefined,
});

export const CallStop: {
  readonly reason: Effect.Effect<StopReason | undefined>;
  readonly context: (read: () => StopReason | undefined) => Context.Context<never>;
} = {
  reason: Read.useSync((read) => read()),
  context: (read) => Context.make(Read, read),
};
