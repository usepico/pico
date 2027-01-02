import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { DaemonApi } from "@usepico/daemon/api";
import { Plugin } from "@usepico/kernel-api";
import settings from "@usepico/settings";
import settingsUi from "@usepico/settings-ui";
import ui from "@usepico/ui";

const daemon = Plugin.define(DaemonApi, {
  setup: () =>
    Effect.succeed({
      restart: { run: () => Effect.succeed({ _tag: "Restarting" as const }) },
      plugins: {
        run: () => Effect.succeed({ page: "0123456789ab", plugins: [], restricted: null }),
      },
      page: { run: () => Effect.succeed({ id: "0123456789ab", files: [] }) },
      "page-file": {
        run: () => Effect.succeed({ _tag: "Refused" as const, reason: "no such page" as const }),
      },
      switch: { run: () => Effect.succeed({ _tag: "Switched" as const }) },
      switches: { run: () => Effect.succeed({ _tag: "Switches" as const, plugins: [] }) },
    }),
});

const statusBeside = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [settingsUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === settingsUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/ui, pico/settings and pico/daemon, and off without any of them", () =>
  Effect.gen(function* () {
    expect(yield* statusBeside([ui, settings, daemon])).toStrictEqual({ _tag: "On" });
    const off = (plugins: ReadonlyArray<string>) => ({
      _tag: "Off",
      reason: { _tag: "Requires", plugins },
    });
    expect(yield* statusBeside([settings, daemon])).toStrictEqual(off(["pico/ui"]));
    expect(yield* statusBeside([ui, daemon])).toStrictEqual(off(["pico/settings"]));
    expect(yield* statusBeside([ui, settings])).toStrictEqual(off(["pico/daemon"]));
  }),
);
