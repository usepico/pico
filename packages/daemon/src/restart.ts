import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import type { Started } from "@usepico/page-build/page";
import { DaemonApi, Restarting } from "./api.ts";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

export const daemonPlugin = (restart: Effect.Effect<void>, started: Effect.Effect<Started>) =>
  Plugin.define(DaemonApi, {
    setup: () =>
      Effect.succeed({
        restart: { run: () => Effect.as(restart, Restarting.make({})) },
        plugins: { run: () => started },
      }),
  });
