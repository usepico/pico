import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { LoopApi } from "@usepico/loop/api";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { ReadyModels } from "../ready-models.ts";

export class Reread extends Command.Service<Reread>()("pico/models-ui/Reread", {
  invalidates: () => [ReadyModels],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export class Switch extends Command.Service<Switch>()("pico/models-ui/Switch", {
  args: { session: SessionId, model: ModelRef },
  success: Schema.Void,
  error: Schema.String,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ session, model }) =>
          daemon.call(LoopApi.actions["set-model"], { session, model }).pipe(
            Effect.mapError((failed) =>
              failed._tag === "Offline" ? "pico is not connected" : failed.message,
            ),
            Effect.flatMap((answer) =>
              answer._tag === "NoSession" ? Effect.fail(`no session ${session}`) : Effect.void,
            ),
          ),
    ),
  );
}
