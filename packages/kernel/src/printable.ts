import * as Cause from "effect/Cause";

const unprintable = "<unprintable value>";

export const describe = (thrown: unknown): string => {
  try {
    return String(thrown instanceof Error ? thrown.message : thrown);
  } catch {
    return unprintable;
  }
};

const printableReason = (reason: Cause.Reason<unknown>): Cause.Reason<unknown> => {
  try {
    Cause.pretty(Cause.fromReasons([reason]));
    return reason;
  } catch {
    return Cause.isFailReason(reason)
      ? Cause.makeFailReason(unprintable)
      : Cause.makeDieReason(unprintable);
  }
};

export const printable = (cause: Cause.Cause<unknown>): Cause.Cause<unknown> =>
  Cause.fromReasons(cause.reasons.map(printableReason));
