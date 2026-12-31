import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import composerUi from "@usepico/composer-ui";
import mentions from "@usepico/mentions";
import mentionsUi from "@usepico/mentions-ui";
import ui from "@usepico/ui";

const statusOf = (plugin: Enabled["definition"], others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [plugin, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find((one) => one.plugin.definition === plugin)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui, pico/composer-ui and pico/mentions, and off without any", () =>
  Effect.gen(function* () {
    const all = [ui, composerUi, mentions];
    expect(yield* statusOf(mentionsUi, all)).toStrictEqual({ _tag: "On" });
    for (const [missing, name] of [
      [composerUi, "pico/composer-ui"],
      [mentions, "pico/mentions"],
    ] as const)
      expect(
        yield* statusOf(
          mentionsUi,
          all.filter((one) => one !== missing),
        ),
      ).toStrictEqual({ _tag: "Off", reason: { _tag: "Requires", plugins: [name] } });
  }),
);

it.effect("leaves pico/composer-ui on without pico/mentions-ui", () =>
  Effect.gen(function* () {
    expect(yield* statusOf(composerUi, [ui])).toStrictEqual({ _tag: "On" });
  }),
);
