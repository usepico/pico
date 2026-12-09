import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type ActionTable, actionTable } from "./action-table.ts";
import { boot } from "./boot.ts";
import { ignoreBootSteps, type OnBootStep } from "./boot-step.ts";
import type { Enabled } from "./enabled.ts";
import { type PluginStatuses, pluginStatuses } from "./plugin-statuses.ts";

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
