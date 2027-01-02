import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import { Attention } from "./service/attention.ts";

// What the app knows of one host's connection. Connected with no attention is a pico that gives no count.
export const Line = Schema.Union([
  Schema.TaggedStruct("Connecting", {}),
  Schema.TaggedStruct("Connected", { attention: Schema.NullOr(Attention) }),
  // since is when this app saw the connection end, in ms since the epoch, or null when it never did.
  Schema.TaggedStruct("Offline", { since: Schema.NullOr(Schema.Finite) }),
  Schema.TaggedStruct("Refused", {}),
]);
export type Line = typeof Line.Type;

// How the phone writes a time: its locale and its 12 or 24 hour setting.
export const Clock = Schema.Struct({
  locale: Schema.String,
  hour12: Schema.Boolean,
  timeZone: Schema.String,
});
export type Clock = typeof Clock.Type;

export const CountsView = Schema.Struct({
  // The phone's time in ms since the epoch, as of this value.
  now: Schema.Finite,
  clock: Clock,
  lines: Schema.Record(Schema.String, Line),
});
export type CountsView = typeof CountsView.Type;

export class CountsState extends Query.StreamService<CountsState>()("pico/ui-mobile/CountsState", {
  success: CountsView,
}) {}
