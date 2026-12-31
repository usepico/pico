import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import conversationUi from "@usepico/conversation-ui";
import diffUi from "@usepico/diff-ui";
import editUi from "@usepico/edit-ui";
import filesTools from "@usepico/files-tools";
import filesUi from "@usepico/files-ui";
import ui from "@usepico/ui";

const statusWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [editUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === editUi)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is off without pico/ui, pico/conversation-ui, pico/files-tools or pico/diff-ui, and says which",
  () =>
    Effect.gen(function* () {
      for (const [others, missing] of [
        [[conversationUi, filesTools, filesUi, diffUi], "pico/ui"],
        [[ui, filesTools, filesUi, diffUi], "pico/conversation-ui"],
        [[ui, conversationUi, filesUi, diffUi], "pico/files-tools"],
        [[ui, conversationUi, filesTools, filesUi], "pico/diff-ui"],
      ] as const) {
        const status = yield* statusWith(others);
        expect(status).toMatchObject({
          _tag: "Off",
          reason: { _tag: "Requires", plugins: expect.arrayContaining([missing]) },
        });
      }
    }),
);

it.effect("is off without pico/files-ui, because pico/diff-ui is off without it", () =>
  Effect.gen(function* () {
    expect(yield* statusWith([ui, conversationUi, filesTools, diffUi])).toMatchObject({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: expect.arrayContaining(["pico/diff-ui"]) },
    });
  }),
);
