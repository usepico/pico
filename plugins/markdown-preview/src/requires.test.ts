import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import filesUi from "@usepico/files-ui";
import markdownUi from "@usepico/markdown-ui";
import ui from "@usepico/ui";
import markdownPreview from "@usepico/markdown-preview";

const statusWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [markdownPreview, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === markdownPreview)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside pico/ui, pico/files-ui and pico/markdown-ui, and off without either of the last two",
  () =>
    Effect.gen(function* () {
      expect(yield* statusWith([ui, filesUi, markdownUi])).toStrictEqual({ _tag: "On" });
      expect(yield* statusWith([ui, filesUi])).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["pico/markdown-ui"] },
      });
      expect(yield* statusWith([ui, markdownUi])).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["pico/files-ui"] },
      });
    }),
);
