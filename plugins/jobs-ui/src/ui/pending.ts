import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Job, JobsApi } from "@usepico/jobs/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";

export class Pending extends Query.StreamService<Pending>()("pico/jobs-ui/Pending", {
  args: { session: SessionId },
  success: Schema.Array(Job),
  idleTimeToLive: "0 seconds",
}) {}

export const pending = Pending.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon
          .subscribe(JobsApi.actions.pending, { session })
          .pipe(Stream.catch(() => Stream.never)),
  ),
);
