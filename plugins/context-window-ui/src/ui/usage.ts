import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { CompactionApi, ContextUsage } from "@usepico/compaction/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";

export class Usage extends Query.StreamService<Usage>()("pico/context-window-ui/Usage", {
  args: { session: SessionId },
  success: Schema.Struct({ session: SessionId, usage: Schema.NullOr(ContextUsage) }),
}) {}

export const usage = Usage.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon.subscribe(CompactionApi.actions.context, { session }).pipe(
          Stream.retry(Schedule.spaced("1 second")),
          Stream.map((now) => ({ session, usage: now })),
          Stream.catch(() => Stream.never),
        ),
  ),
);
