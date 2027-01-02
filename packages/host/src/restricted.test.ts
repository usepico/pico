import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  exists,
  fixture,
  off,
  on,
  plain,
  readFile,
  reportOf,
  tempHome,
  writeFile,
  writeToml,
} from "../test/host.ts";
import { manifest, plugin } from "../test/user-plugins.ts";

const reason = "pico runs restricted";

const presetPlugin = (home: string, defaultEnabled: boolean) =>
  Effect.gen(function* () {
    const dir = `${home}/release/preset`;
    yield* writeFile(
      `${dir}/package.json`,
      '{"name": "@acme/plugin-quiet", "exports": {".": "index.ts"}}',
    );
    yield* writeFile(
      `${dir}/index.ts`,
      `import quiet from "${fixture("plugin-quiet")}/src/index.ts";\nexport default { ...quiet, defaultEnabled: ${defaultEnabled} };\n`,
    );
    return dir;
  });

describe("Host.layer restricted", () => {
  it.effect(
    "starts the builtin plugins and the preset whatever pico.toml says, even a pico.toml that does not parse, and leaves it as it was",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const preset = yield* presetPlugin(home, false);
        const toml = '[plugins."@acme/plugin-quiet"\nenabled = false\n';
        yield* writeToml(home, toml);
        const { plugins, warnings } = yield* reportOf(home, [plain], { preset }, undefined, {
          reason,
          preset: ["@acme/plugin-quiet"],
        });
        expect(plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@acme/plugin-quiet", on],
          ["@usepico/test-plain", on],
        ]);
        expect(warnings).toStrictEqual([]);
        expect(yield* readFile(`${home}/user/pico.toml`)).toBe(toml);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off each own plugin outside the preset without importing it, and each user plugin, whatever its folder holds, all for the reason and as problems",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const preset = yield* presetPlugin(home, true);
        yield* plugin(home, "clock");
        yield* plugin(home, "torn", { "package.json": "{" });
        yield* writeToml(home, '[plugins."@me/clock"]\nenabled = false\n');
        const report = yield* reportOf(
          home,
          [],
          { preset, boom: fixture("plugin-boom") },
          "exit 1",
          { reason, preset: ["@acme/plugin-quiet"] },
        );
        expect(report.plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@acme/plugin-boom", off(reason)],
          ["@acme/plugin-quiet", on],
          ["@me/clock", off(reason)],
          ["user/plugins/torn", off(reason)],
        ]);
        expect(yield* exists(`${home}/user/plugins/clock/imported`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists each plugin as pico.toml would choose it when empty, so that one pico.toml turns off waits for a restart and one outside the preset shows the reason",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const preset = yield* presetPlugin(home, true);
        yield* plugin(home, "clock", { "package.json": manifest("@me/clock") });
        yield* writeToml(home, '[plugins."@acme/plugin-quiet"]\nenabled = false\n');
        const { switches } = yield* reportOf(home, [], { preset }, "exit 1", {
          reason,
          preset: ["@acme/plugin-quiet"],
        });
        expect(switches.map((row) => [row.package, row.enabledAtStart])).toStrictEqual([
          ["@acme/plugin-quiet", true],
          ["@me/clock", true],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists a preset plugin that is off by default as off at start, though a restricted start runs it",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const preset = yield* presetPlugin(home, false);
        const { plugins, switches } = yield* reportOf(home, [plain], { preset }, undefined, {
          reason,
          preset: ["@acme/plugin-quiet"],
        });
        expect(plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@acme/plugin-quiet", on],
          ["@usepico/test-plain", on],
        ]);
        expect(switches.map((row) => [row.package, row.enabledAtStart])).toStrictEqual([
          ["@acme/plugin-quiet", false],
          ["@usepico/test-plain", true],
        ]);
      }).pipe(Effect.scoped),
  );
});
