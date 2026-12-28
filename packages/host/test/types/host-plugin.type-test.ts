// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import { Plugin } from "@usepico/kernel-api";

const definition = Plugin.define(Plugin.api("test/typed", {}), { setup: () => Effect.void });
const { defaultEnabled: _, ...withoutDefault } = definition;

export const accepted: Host.HostPlugin = { package: "@test/typed", definition };
// @ts-expect-error a definition without defaultEnabled
export const noDefault: Host.HostPlugin = { package: "@test/typed", definition: withoutDefault };

export const described: Host.HostPlugin = {
  package: "@test/typed",
  description: "Is typed.",
  definition,
};
// @ts-expect-error a description that is not a text
export const numbered: Host.HostPlugin = { package: "@test/typed", description: 7, definition };
