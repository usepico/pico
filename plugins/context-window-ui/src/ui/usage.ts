import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { CompactionApi, ContextUsage } from "@usepico/compaction/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { ContextWindowUiApi } from "../api.ts";

export class Usage extends Query.StreamService<Usage>()("pico/context-window-ui/Usage", {
  args: { session: SessionId },
  success: Schema.Struct({ session: SessionId, usage: Schema.NullOr(ContextUsage) }),
}) {}

const usageLayer = Usage.toLayer(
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

export class Cost extends Command.Service<Cost>()("pico/context-window-ui/Cost", {
  args: { session: SessionId },
  success: Schema.NullOr(Schema.Finite),
}) {}

const costLayer = Cost.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }) =>
        daemon
          .call(ContextWindowUiApi.actions.cost, { session })
          .pipe(Effect.orElseSucceed(() => null)),
  ),
);

export const usage = Layer.mergeAll(usageLayer, costLayer);
