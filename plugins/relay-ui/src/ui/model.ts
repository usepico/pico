import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { Device, DeviceId } from "@usepico/devices/api";
import { Code, CopyState } from "./code.ts";
import { Link } from "./commands.ts";

export const List = UiSchema.TaggedEnum({
  Loading: {},
  NotConnected: {},
  Failed: { reason: Schema.String },
  Listed: { phones: Schema.Array(Device) },
});

// A phone whose revoke was pressed: failed is null until pico answers.
const Revoking = Schema.Struct({ id: DeviceId, failed: Schema.NullOr(Schema.String) });

export const Model = Schema.Struct({
  list: List,
  code: Code,
  asking: Schema.NullOr(DeviceId),
  revoking: Schema.Array(Revoking),
});

export const Message = UiSchema.TaggedEnum({
  Listed: { phones: Schema.Array(Device) },
  NotConnected: {},
  FailedList: { reason: Schema.String },
  PressedNewCode: {},
  Offered: { link: Link, expiresAt: Schema.Int },
  FailedOffer: { offline: Schema.Boolean, reason: Schema.String },
  Expired: { expiresAt: Schema.Int },
  PressedCopy: {},
  EndedCopy: { expiresAt: Schema.Int, copy: CopyState },
  PressedRevoke: { id: DeviceId },
  Cancelled: { id: DeviceId },
  Confirmed: { id: DeviceId },
  FailedRevoke: { id: DeviceId, reason: Schema.String },
});
