import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import composerUi from "@usepico/composer-ui";
import ui from "@usepico/ui";

const statusOnKernelWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [composerUi, ...others].map((definition) => ({
      definition,
      settings: {},
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === composerUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui, and off without it", () =>
  Effect.gen(function* () {
    expect(yield* statusOnKernelWith([ui])).toStrictEqual({ _tag: "On" });
    expect(yield* statusOnKernelWith([])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/ui"] },
    });
  }),
);
