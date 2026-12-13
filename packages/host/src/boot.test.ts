import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import {
  asUi,
  counted,
  exists,
  fable,
  readToml,
  reportOf,
  S1,
  tempHome,
  tomlFile,
  writeToml,
} from "../test/host.ts";

const on = { _tag: "On" } as const;

const create = Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
const list = Actions.call(TranscriptApi.actions.list, {});

describe("Host.layer", () => {
  it.effect(
    "boots every plugin from a home with no pico.toml, keeps each one's data under data/<package>, and writes no pico.toml",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const { report, result } = yield* asUi(
          home,
          Effect.all({ created: create, sessions: list }),
        );
        expect(report).toStrictEqual({
          plugins: [
            { package: "@pico/plugin-loop", name: "pico/loop", status: on },
            { package: "@pico/plugin-models", name: "pico/models", status: on },
            { package: "@pico/plugin-tools", name: "pico/tools", status: on },
            { package: "@pico/plugin-transcript", name: "pico/transcript", status: on },
            { package: "@pico/test-ui", name: "test/ui", status: on },
          ],
          warnings: [],
        });
        expect(result).toStrictEqual({
          created: { _tag: "Created" },
          sessions: [{ id: S1, cwd: "/tmp/w" }],
        });
        expect(yield* exists(`${home}/data/@pico/plugin-transcript/transcript.db`)).toBe(true);
        expect(yield* exists(tomlFile(home))).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("finds a session created before a restart on the same home", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* asUi(home, create);
      const { result } = yield* asUi(home, list);
      expect(result).toStrictEqual([{ id: S1, cwd: "/tmp/w" }]);
    }).pipe(Effect.scoped),
  );

  it.effect("dies when two plugins have the same package, before any setup", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(home, [plugin.plugin, plugin.plugin]));
      expect(exit).toStrictEqual(Exit.die("two plugins have the package @pico/test-counted"));
      expect(plugin.setups()).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves pico.toml byte for byte as it was", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const text =
        '# mine\n[plugins."@pico/plugin-models"]\nauthFile   =   "/x/agent.db"  # here\n\n[plugins."@acme/nothing"]\n';
      yield* writeToml(home, text);
      yield* asUi(home, list);
      expect(new TextDecoder().decode(yield* readToml(home))).toBe(text);
    }).pipe(Effect.scoped),
  );
});
