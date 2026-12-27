import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Host from "@usepico/host";
import { Plugin } from "@usepico/kernel-api";
import type { Started } from "@usepico/page-build/page";
import { DaemonApi, Restarting } from "./api.ts";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

export const daemonPlugin = (
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  switching: Effect.Effect<Host.Switching>,
) =>
  Plugin.define(DaemonApi, {
    setup: () =>
      Effect.succeed({
        restart: { run: () => Effect.as(restart, Restarting.make({})) },
        plugins: { run: () => started },
        switch: {
          run: (changes) =>
            Effect.flatMap(switching, (host) => host.switch(changes)).pipe(
              Effect.as({ _tag: "Switched" } as const),
              Effect.catchTag("SwitchRefused", ({ message }) =>
                Effect.succeed({ _tag: "Refused", message } as const),
              ),
            ),
        },
        switches: {
          run: () =>
            Effect.flatMap(switching, (host) => host.switches).pipe(
              Effect.map((rows) => ({
                _tag: "Switches" as const,
                plugins: rows.map((row) => ({
                  ...row,
                  name: row.name ?? null,
                  description: row.description ?? null,
                  requires: row.requires ?? null,
                })),
              })),
              Effect.catchTag("BadConfig", ({ message }) =>
                Effect.succeed({ _tag: "Unreadable", message } as const),
              ),
            ),
        },
      }),
  });
