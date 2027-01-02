import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { sessionsWith } from "../archived/archived-ids.ts";

// The sessions that pico/loop/states says are paused: an open run that waits for the person's message.
export class PausedIds extends Query.StreamService<PausedIds>()("pico/conversation-ui/PausedIds", {
  success: Schema.Array(SessionId),
}) {}

export const pausedIds = PausedIds.toLayer(
  Daemon.useSync((daemon) => () => sessionsWith(daemon, ({ paused }) => paused)),
);
