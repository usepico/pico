import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import type { Device } from "@usepico/relay/api";
import { Link } from "./commands.ts";

const CopyState = UiSchema.TaggedEnum({
  NotCopied: {},
  Copied: {},
  FailedCopy: { reason: Schema.String },
});

// ended says why the code being made no longer works, when that is known before it arrives.
export const Code = UiSchema.TaggedEnum({
  None: {},
  Making: { ended: Schema.NullOr(Schema.String) },
  Shown: { link: Link, expiresAt: Schema.Int, copy: CopyState },
  Ended: { why: Schema.String },
  Refused: { offline: Schema.Boolean, reason: Schema.String },
});
type Code = typeof Code.Type;

export { CopyState };

export const ended = (code: Code, why: string): Code => {
  switch (code._tag) {
    case "Making":
      return Code.Making({ ended: why });
    case "Shown":
      return Code.Ended({ why });
    case "Refused":
      return Code.None();
    case "None":
    case "Ended":
      return code;
  }
};

export const expired = "The code expired.";
export const revoked = "The code was removed: revoking a phone voids it too.";
export const restarted = "The code was removed: pico may have restarted, which voids it.";

export const whyEnded = (before: ReadonlyArray<Device>, after: ReadonlyArray<Device>): string => {
  const paired = after.find(({ id }) => before.every((phone) => phone.id !== id));
  if (paired !== undefined) return `${paired.name} was paired. Each code pairs one phone.`;
  return before.some(({ id }) => after.every((phone) => phone.id !== id)) ? revoked : restarted;
};
