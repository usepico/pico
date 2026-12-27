import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import { AutomationApi } from "@usepico/automation/api";
import { Daemon } from "@usepico/ui/client";
import { Handover } from "../handover.ts";
import { Message } from "./message.ts";

export class Interrupt extends Command.Service<Interrupt>()("pico/automation-ui/Interrupt", {
  args: { execution: Schema.String },
  success: Message,
}) {}
export class GiveBack extends Command.Service<GiveBack>()("pico/automation-ui/GiveBack", {
  args: { automation: Schema.String, payload: Schema.Json },
  success: Message,
}) {}

export const commands = Component.provide(
  Layer.mergeAll(
    Interrupt.toLayer(
      Daemon.useSync(
        (daemon) =>
          ({ execution }) =>
            daemon.call(AutomationApi.actions.interrupt, { execution }).pipe(
              Effect.map((answer) =>
                Message.Interrupted({
                  text: answer._tag === "NotFound" ? "pico has no such execution any more." : null,
                }),
              ),
              Effect.catch((failed) =>
                Effect.succeed(
                  Message.Interrupted({
                    text: failed._tag === "Offline" ? "pico is not connected." : failed.message,
                  }),
                ),
              ),
            ),
      ),
    ),
    GiveBack.toLayer(
      Handover.useSync(
        (handover) =>
          ({ automation, payload }) =>
            Effect.as(handover.give(automation, payload), Message.GaveBack()),
      ),
    ),
  ),
);
