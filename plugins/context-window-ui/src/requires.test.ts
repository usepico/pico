import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { compaction } from "@usepico/compaction";
import { completion } from "@usepico/completion";
import { composerUi } from "@usepico/composer-ui";
import contextWindowUi from "@usepico/context-window-ui";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import loop from "@usepico/loop";
import { models } from "@usepico/models";
import { transcript } from "@usepico/transcript";
import { ui } from "@usepico/ui";

const others = {
  "pico/ui": ui,
  "pico/composer-ui": composerUi,
  "pico/compaction": compaction,
  "pico/completion": completion,
  "pico/loop": loop,
  "pico/models": models,
  "pico/transcript": transcript,
};

const statusWithout = (missing?: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const beside = Object.entries(others).flatMap(([name, definition]) =>
      name === missing ? [] : [definition],
    );
    const plugins = [contextWindowUi, ...beside].map((definition: Enabled["definition"]) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === contextWindowUi)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside pico/composer-ui and pico/compaction, and off without either, so no meter calls an action nobody runs",
  () =>
    Effect.gen(function* () {
      expect(yield* statusWithout()).toStrictEqual({ _tag: "On" });
      for (const name of ["pico/composer-ui", "pico/compaction", "pico/ui"])
        expect(yield* statusWithout(name)).toMatchObject({
          _tag: "Off",
          reason: { _tag: "Requires", plugins: expect.arrayContaining([name]) },
        });
    }),
);
