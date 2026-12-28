import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import { AutomationApi } from "@usepico/automation/api";
import { Daemon } from "@usepico/ui/client";
import { Message } from "./message.ts";

export class SetCrons extends Command.Service<SetCrons>()("pico/automation-ui/SetCrons", {
  args: { automation: Schema.String, on: Schema.Boolean },
  success: Message,
}) {}

export const commands = Component.provide(
  Layer.mergeAll(
    SetCrons.toLayer(
      Daemon.useSync(
        (daemon) =>
          ({ automation, on }) =>
            daemon.call(AutomationApi.actions["set-crons"], { automation, on }).pipe(
              Effect.map((answer) =>
                Message.CronsSaved({
                  text:
                    answer._tag === "NoAutomation"
                      ? "pico has no automation of this name any more."
                      : null,
                }),
              ),
              Effect.catch((failed) =>
                Effect.succeed(
                  Message.CronsSaved({
                    text: failed._tag === "Offline" ? "pico is not connected." : failed.message,
                  }),
                ),
              ),
            ),
      ),
    ),
  ),
);
