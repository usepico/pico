import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import conversationUi from "@usepico/conversation-ui";
import { HistoryApi } from "@usepico/history/api";
import historyUi from "@usepico/history-ui";
import paletteUi from "@usepico/palette-ui";
import { Plugin } from "@usepico/kernel-api";
import settings from "@usepico/settings";
import transcript from "@usepico/transcript";
import ui from "@usepico/ui";

const history = Plugin.define(HistoryApi, {
  setup: () =>
    Effect.succeed({
      search: { run: () => Effect.die("not searched") },
      read: { run: () => Effect.die("not read") },
    }),
});

const statusBeside = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [historyUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === historyUi)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside pico/history, pico/conversation-ui and pico/palette-ui, and off without any",
  () =>
    Effect.gen(function* () {
      const all = [ui, transcript, history, conversationUi, paletteUi, settings];
      expect(yield* statusBeside(all)).toStrictEqual({ _tag: "On" });
      const without = (plugin: Enabled["definition"]) => all.filter((each) => each !== plugin);
      expect(yield* statusBeside(without(history))).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["pico/history"] },
      });
      expect(yield* statusBeside(without(conversationUi))).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["pico/conversation-ui"] },
      });
      expect(yield* statusBeside(without(paletteUi))).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["pico/palette-ui"] },
      });
    }),
);
