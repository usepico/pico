import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { DeviceId, DevicesApi } from "@usepico/devices/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";

export const Link = Schema.Redacted(Schema.String);

const Refusal = Schema.Struct({ offline: Schema.Boolean, reason: Schema.String });

export const reasonOf = (failed: DaemonFailed) =>
  failed._tag === "Offline" ? "pico is not connected" : failed.message;

export class Offer extends Command.Service<Offer>()("pico/relay-ui/Offer", {
  success: Schema.Struct({ link: Link, expiresAt: Schema.Int }),
  error: Refusal,
}) {}

const offer = Offer.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      daemon.call(DevicesApi.actions.offer, {}).pipe(
        Effect.map(({ link, expiresAt }) => ({ link: Redacted.make(link), expiresAt })),
        Effect.mapError((failed) => ({
          offline: failed._tag === "Offline",
          reason: reasonOf(failed),
        })),
      ),
  ),
);

export class Revoke extends Command.Service<Revoke>()("pico/relay-ui/Revoke", {
  args: { id: DeviceId },
  success: Schema.Void,
  error: Schema.String,
}) {}

// Detached, so that a page closed right after the press still revokes the phone.
const revoke = Revoke.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ id }) =>
        daemon
          .call(DevicesApi.actions.revoke, { id })
          .pipe(
            Effect.asVoid,
            Effect.mapError(reasonOf),
            Effect.forkDetach({ startImmediately: true }),
            Effect.flatMap(Fiber.join),
          ),
  ),
);

// The browser's own, which the types this package is checked with leave out.
declare const navigator: {
  readonly clipboard: { readonly writeText: (text: string) => Promise<void> };
};

export class Copy extends Command.Service<Copy>()("pico/relay-ui/Copy", {
  args: { link: Link },
  success: Schema.Void,
  error: Schema.String,
}) {}

const copy = Copy.toLayer(({ link }) =>
  Effect.tryPromise({
    try: () => navigator.clipboard.writeText(Redacted.value(link)),
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  }),
);

export const commands = Layer.mergeAll(offer, revoke, copy);
