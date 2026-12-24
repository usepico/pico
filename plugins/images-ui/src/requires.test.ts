import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import images from "@usepico/images";
import imagesUi from "@usepico/images-ui";
import ui from "@usepico/ui";

const statusOnKernelWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [imagesUi, ...others].map((definition) => ({
      definition,
      settings: {},
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === imagesUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui and pico/images, and off without either", () =>
  Effect.gen(function* () {
    const offWithout = (name: string) => ({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: [name] },
    });
    expect(yield* statusOnKernelWith([ui, images])).toStrictEqual({ _tag: "On" });
    expect(yield* statusOnKernelWith([ui])).toStrictEqual(offWithout("pico/images"));
    expect(yield* statusOnKernelWith([images])).toStrictEqual(offWithout("pico/ui"));
  }),
);
