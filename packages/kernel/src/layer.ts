import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type ActionTable, actionTable } from "./calls/action-table.ts";
import { boot } from "./boot/boot.ts";
import { ignoreBootSteps, type OnBootStep } from "./boot/boot-step.ts";
import type { Enabled } from "./boot/plugin.ts";
import { type PluginStatuses, pluginStatuses } from "./boot/plugin-statuses.ts";

export const layer = (options: {
  readonly plugins: ReadonlyArray<Enabled>;
  readonly onBootStep?: OnBootStep;
}): Layer.Layer<PluginStatuses | ActionTable> =>
  Layer.effectContext(
    Effect.map(
      boot(options.plugins, options.onBootStep ?? ignoreBootSteps),
      ({ statuses, actions }) => Context.merge(pluginStatuses(statuses), actionTable(actions)),
    ),
  );
