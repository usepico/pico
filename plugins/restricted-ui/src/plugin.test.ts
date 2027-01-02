import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import ui from "@usepico/ui";
import { RestrictedBar } from "./api.ts";
import restrictedUi from "./index.ts";
import restrictedUiWindow from "./ui.ts";

const statusBeside = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [restrictedUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === restrictedUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is off unless it is turned on, and needs pico/ui", () =>
  Effect.gen(function* () {
    expect(restrictedUi.defaultEnabled).toBe(false);
    expect(yield* statusBeside([ui])).toStrictEqual({ _tag: "On" });
    expect(yield* statusBeside([])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/ui"] },
    });
  }),
);

it("adds its button to the end of the window's top bar", () => {
  expect(restrictedUiWindow.bar).toStrictEqual([RestrictedBar]);
});
