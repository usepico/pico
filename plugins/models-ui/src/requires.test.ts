import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import images from "@usepico/images";
import loop from "@usepico/loop";
import models from "@usepico/models";
import modelsUi from "@usepico/models-ui";
import transcript from "@usepico/transcript";
import ui from "@usepico/ui";

const others = { "pico/ui": ui, "pico/models": models, "pico/loop": loop };

const statusWithout = (missing?: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const beside = Object.entries(others).flatMap(([name, definition]) =>
      name === missing ? [] : [definition],
    );
    const plugins = [modelsUi, transcript, images, ...beside].map(
      (definition: Enabled["definition"]) => ({
        definition,
        settings: {},
        paths: { data: dir, user: dir, homedir: dir },
      }),
    );
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === modelsUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui, pico/models and pico/loop, and off without any of them", () =>
  Effect.gen(function* () {
    expect(yield* statusWithout()).toStrictEqual({ _tag: "On" });
    const offWithout = (name: string) => ({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: [name] },
    });
    expect(yield* statusWithout("pico/ui")).toStrictEqual(offWithout("pico/ui"));
    expect(yield* statusWithout("pico/loop")).toStrictEqual(offWithout("pico/loop"));
    expect(yield* statusWithout("pico/models")).toMatchObject({ _tag: "Off" });
  }),
);
