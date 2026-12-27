import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ask } from "@usepico/ask";
import { composerUi } from "@usepico/composer-ui";
import { conversationUi } from "@usepico/conversation-ui";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import loop from "@usepico/loop";
import { models } from "@usepico/models";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { ui } from "@usepico/ui";

const others = {
  "pico/composer-ui": composerUi,
  "pico/conversation-ui": conversationUi,
  "pico/loop": loop,
  "pico/tools": tools,
  "pico/ui": ui,
};

const statusWithout = (missing?: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const beside = Object.entries(others).flatMap(([name, definition]) =>
      name === missing ? [] : [definition],
    );
    const plugins = [ask, transcript, models, ...beside].map(
      (definition: Enabled["definition"]) => ({
        definition,
        settings: {},
        paths: { data: dir, user: dir, homedir: dir },
      }),
    );
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === ask)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside pico/conversation-ui and pico/composer-ui, and off without either, so the model never asks what nobody can see",
  () =>
    Effect.gen(function* () {
      expect(yield* statusWithout()).toStrictEqual({ _tag: "On" });
      const offWithout = (name: string) => ({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: [name] },
      });
      expect(yield* statusWithout("pico/conversation-ui")).toMatchObject({ _tag: "Off" });
      expect(yield* statusWithout("pico/composer-ui")).toStrictEqual(
        offWithout("pico/composer-ui"),
      );
    }),
);
