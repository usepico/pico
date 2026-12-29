import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { ToolsApi } from "@usepico/tools/api";
import { called, said, systemIn, toolNamesIn } from "@usepico/pi-providers/testing";
import { SettingsToolsApi } from "./api.ts";
import {
  answersOf,
  assign,
  S1,
  tempDir,
  turn,
  valueOf,
  via,
  volume,
  withKernel,
} from "../test/pico.ts";

describe("the settings tools", () => {
  it.effect(
    "are not in a request by name, the system prompt names them under their group, and tool_search finds both",
    () =>
      Effect.gen(function* () {
        const { result, bodies } = yield* withKernel(
          yield* tempDir,
          [[called("c1", "tool_search", { query: "settings" })], [said("ok")]],
          () => turn("what can change settings"),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["tool_search", "tool_run"]);
        expect(systemIn(bodies[0])).toStrictEqual([
          "Deferred tools (tool_search finds, tool_run calls):\n- settings (settings_list, settings_save): List and change pico's settings, such as how long automations are kept.",
        ]);
        const found = answersOf(result)[0]?.text ?? "";
        expect(found).toMatch(/^settings_save \(pico\/settings-tools\/save\): /mu);
        expect(found).toMatch(/^settings_list \(pico\/settings-tools\/list\): /mu);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cannot be called by a session whose profile denies them, by name, through tool_run or as pico/repl does, and can once the profile allows them",
    () =>
      Effect.gen(function* () {
        const set = { set: { [volume.key]: 3 } };
        const { result } = yield* withKernel(
          yield* tempDir,
          [
            [called("c1", "settings_save", set)],
            via("c2", "settings_save", set),
            [said("no")],
            via("c3", "settings_save", set),
            [said("yes")],
          ],
          () =>
            Effect.gen(function* () {
              yield* assign("locked");
              yield* turn("save", 1);
              const repl = yield* Effect.exit(
                Actions.call(ToolsApi.actions.run, {
                  session: S1,
                  cwd: "/tmp/w",
                  name: "settings_save",
                  input: set,
                }),
              );
              const kept = yield* valueOf(volume.key);
              yield* assign("open");
              const entries = yield* turn("save again", 2);
              return { repl: repl._tag, kept, entries, saved: yield* valueOf(volume.key) };
            }),
          {
            profiles: [{ name: "locked", deny: ["pico/settings-tools/*"] }, { name: "open" }],
          },
        );
        expect(result.repl).toBe("Failure");
        expect(result.kept).toBe(5);
        expect(answersOf(result.entries).map(({ call, failed }) => [call, failed])).toStrictEqual([
          ["c1", true],
          ["c2", true],
          ["c3", false],
        ]);
        expect(result.saved).toBe(3);
      }).pipe(Effect.scoped),
  );

  it("give each call longer than the pico/settings calls inside it", () => {
    const { list, save } = SettingsToolsApi.actions;
    const millis = (timeout: Duration.Duration | undefined) =>
      timeout === undefined ? 0 : Duration.toMillis(timeout);
    expect(millis(list.timeout)).toBeGreaterThan(millis(SettingsApi.actions.list.timeout));
    expect(millis(save.timeout)).toBeGreaterThan(
      millis(SettingsApi.actions.save.timeout) + millis(SettingsApi.actions.list.timeout),
    );
  });
});
