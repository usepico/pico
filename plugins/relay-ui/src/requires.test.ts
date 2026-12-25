import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import relayUi from "@usepico/relay-ui";
import ui from "@usepico/ui";

const statusBeside = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [relayUi, ...others].map((definition) => ({
      definition,
      settings: {},
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === relayUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui also without pico/relay, and off without pico/ui", () =>
  Effect.gen(function* () {
    expect(yield* statusBeside([ui])).toStrictEqual({ _tag: "On" });
    expect(yield* statusBeside([])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/ui"] },
    });
  }),
);
