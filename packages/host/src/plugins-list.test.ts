import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as References from "effect/References";
import { Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { homeWith } from "../test/boot.ts";
import { writeAt } from "../test/files.ts";
import { hosted, probe } from "../test/hosted.ts";

const toml = `# restart checks
[plugins."test/fine"]
limit = 3

[plugins."test/quiet"]
`;

describe("plugins_list", () => {
  it.effect("gives an afterStartup work that calls it at once the whole status table", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      // One op per turn runs the work the core forks before the host has built its report.
      const host = yield* Effect.provideService(hosted(home), References.MaxOpsBeforeYield, 1);
      expect(host.report.plugins.length).toBeGreaterThan(2);
      expect(Exit.isSuccess(host.listed) && host.listed.value).toStrictEqual({
        ...host.report,
        restartPending: false,
      });
    }),
  );

  it.effect(
    "says a restart is pending once pico.toml holds other values than at boot, and not for a comment or layout change",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const pending = host.call(
          Effect.all([
            Effect.map(Actions.call(Host.Plugins.actions.list, {}), (list) => list.restartPending),
            ...["test/fine", "test/quiet"].map((plugin) =>
              Effect.map(
                Actions.call(Host.Config.actions.get, { plugin: PluginId.make(plugin) }),
                (view) => view.restartPending,
              ),
            ),
          ]),
        );
        expect(yield* pending).toStrictEqual([false, false, false]);
        yield* writeAt(
          `${home}/user/pico.toml`,
          '# reformatted\n[plugins."test/quiet"]\n[plugins."test/fine"]   # moved\nlimit   =   3\n',
        );
        expect(yield* pending).toStrictEqual([false, false, false]);
        yield* writeAt(`${home}/user/pico.toml`, `${toml}enabled = false\n`);
        expect(yield* pending).toStrictEqual([true, false, true]);
        yield* writeAt(`${home}/user/pico.toml`, `${toml}[plugins."test/nobody"]\n`);
        expect(yield* pending).toStrictEqual([true, false, false]);
        yield* writeAt(`${home}/user/pico.toml`, "[plugins\n");
        expect(yield* host.call(Actions.call(Host.Plugins.actions.list, {}))).toStrictEqual({
          ...host.report,
          restartPending: true,
        });
      }),
  );
});
