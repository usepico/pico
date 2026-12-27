import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import automation from "@usepico/automation";
import automationUi from "@usepico/automation-ui";
import settings from "@usepico/settings";
import ui from "@usepico/ui";

const statusBeside = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [automationUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === automationUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui and pico/automation, and off without either", () =>
  Effect.gen(function* () {
    expect(yield* statusBeside([ui, automation, settings])).toStrictEqual({ _tag: "On" });
    expect(yield* statusBeside([automation, settings])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/ui"] },
    });
    expect(yield* statusBeside([ui, settings])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/automation"] },
    });
  }),
);
