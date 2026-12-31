import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { conversationUi } from "@usepico/conversation-ui";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { transcript } from "@usepico/transcript";
import { ui } from "@usepico/ui";
import messageRailUi from "@usepico/message-rail-ui";

const others = {
  "pico/ui": ui,
  "pico/conversation-ui": conversationUi,
  "pico/transcript": transcript,
};

const statusWithout = (missing?: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const beside = Object.entries(others).flatMap(([name, definition]) =>
      name === missing ? [] : [definition],
    );
    const plugins = [messageRailUi, ...beside].map((definition: Enabled["definition"]) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === messageRailUi)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside pico/conversation-ui and pico/ui, and off without either, so no side item is listed with nobody to draw it",
  () =>
    Effect.gen(function* () {
      expect(yield* statusWithout()).toStrictEqual({ _tag: "On" });
      for (const name of ["pico/conversation-ui", "pico/ui"])
        expect(yield* statusWithout(name)).toMatchObject({
          _tag: "Off",
          reason: { _tag: "Requires", plugins: expect.arrayContaining([name]) },
        });
    }),
);
