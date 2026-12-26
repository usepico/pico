import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Host from "@usepico/host";
import {
  chosenOff,
  counted,
  off,
  reportOf,
  tempHome,
  writeFile,
  writeToml,
} from "../../test/host.ts";

const own = counted().plugin;

const plugin = (pkg: string, pico: Readonly<Record<string, unknown>> = {}, name = pkg) =>
  `${JSON.stringify({ name, type: "module", pico: { entry: "index.js", ...pico } })}\n`;

// Each plugins.json entry with the package.json its version directory holds, if any, and the reason
// the report gives for it. None of them gets as far as an import.
const entries: ReadonlyArray<{
  readonly key: string;
  readonly version: string;
  readonly manifest?: string;
  readonly chosen?: true;
  readonly reason: (home: string) => string;
}> = [
  {
    key: "../escaped",
    version: "v1",
    reason: () => '"../escaped" is not a valid npm package name',
  },
  ...["..", "a/b/c", "", "Upper", "_private", ".hidden", "@scope/.x"].map((key) => ({
    key,
    version: "v1",
    reason: () => `"${key}" is not a valid npm package name`,
  })),
  { key: "@acme/empty", version: "", reason: () => '"" is not a version name: it is empty' },
  {
    key: "@acme/up",
    version: "../v1",
    reason: () => `"../v1" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'`,
  },
  {
    key: "@acme/dot",
    version: "v1.",
    reason: () => `"v1." is not a version name: it may not end with '.'`,
  },
  {
    key: "@acme/con",
    version: "con.1",
    reason: () => '"con.1" is not a version name: con is a Windows device name',
  },
  {
    key: "@acme/lpt",
    version: "lpt9",
    reason: () => '"lpt9" is not a version name: lpt9 is a Windows device name',
  },
  {
    key: "@usepico/test-counted",
    version: "v1",
    manifest: plugin("@usepico/test-counted"),
    reason: (home) =>
      `${home}/plugins/@usepico/test-counted/v1 is not loaded: the package name @usepico/test-counted is already in use by pico's own plugin`,
  },
  {
    key: "@acme/missing",
    version: "v1",
    reason: (home) => `not installed: ${home}/plugins/@acme/missing/v1 does not exist`,
  },
  {
    key: "@acme/no-manifest",
    version: "v1",
    manifest: "",
    reason: (home) => `${home}/plugins/@acme/no-manifest/v1/package.json does not exist`,
  },
  {
    key: "@acme/not-json",
    version: "v1",
    manifest: "{",
    reason: (home) =>
      `${home}/plugins/@acme/not-json/v1/package.json: JSON Parse error: Expected '}'`,
  },
  {
    key: "@acme/no-pico",
    version: "v1",
    manifest: '{"name": "@acme/no-pico"}',
    reason: (home) => `${home}/plugins/@acme/no-pico/v1/package.json: pico: Missing key`,
  },
  {
    key: "@acme/bad-pico",
    version: "v1",
    manifest: plugin("@acme/bad-pico", { entry: 1 }),
    reason: (home) => `${home}/plugins/@acme/bad-pico/v1/package.json: pico.entry: Expected string`,
  },
  {
    key: "@acme/renamed",
    version: "v1",
    manifest: plugin("@acme/renamed", {}, "@acme/other"),
    reason: (home) =>
      `${home}/plugins/@acme/renamed/v1/package.json names the package @acme/other, not @acme/renamed`,
  },
  {
    key: "@acme/escape",
    version: "v1",
    manifest: plugin("@acme/escape", { entry: "../../../../escape.js" }),
    reason: (home) =>
      `${home}/plugins/@acme/escape/v1/package.json: pico.entry ../../../../escape.js is outside ${home}/plugins/@acme/escape/v1`,
  },
  {
    key: "@acme/rooted",
    version: "v1",
    manifest: plugin("@acme/rooted", { entry: "/tmp/rooted.js" }),
    reason: (home) =>
      `${home}/plugins/@acme/rooted/v1/package.json: pico.entry /tmp/rooted.js is outside ${home}/plugins/@acme/rooted/v1`,
  },
  {
    key: "@acme/disabled",
    version: "v1",
    chosen: true,
    reason: () => "disabled in pico.toml",
  },
  {
    key: "@acme/switch",
    version: "v1",
    reason: () => "bad settings: enabled: Expected boolean",
  },
];

const toml =
  '[plugins."@acme/disabled"]\nenabled = false\n\n[plugins."@acme/switch"]\nenabled = "yes"\n';

const pluginsJson = JSON.stringify(
  Object.fromEntries(entries.map(({ key, version }) => [key, version])),
);

describe("plugins installed on disk", () => {
  it.effect(
    "turns off each plugin plugins.json installs that the host cannot load, naming why, reads pico.toml's enabled before the disk, and boots pico's own",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* writeToml(home, toml);
        yield* writeFile(`${home}/state/plugins.json`, pluginsJson);
        for (const { key, version, manifest } of entries)
          if (manifest !== undefined)
            yield* writeFile(
              `${home}/plugins/${key}/${version}/${manifest === "" ? "index.js" : "package.json"}`,
              manifest,
            );
        const report = yield* reportOf(home, [own]);
        expect(report).toStrictEqual({
          plugins: [
            { package: "@usepico/test-counted", name: "test/counted", status: { _tag: "On" } },
            ...entries.map(({ key, chosen, reason }) => ({
              package: key,
              name: undefined,
              status: (chosen === true ? chosenOff : off)(reason(home)),
            })),
          ].toSorted((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0)),
          warnings: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { what: "not JSON", text: "nope", message: 'JSON Parse error: Unexpected identifier "nope"' },
    {
      what: "an array",
      text: "[]",
      message:
        'invalid type: [], expected an object that maps each plugin package to the version directory in use, such as {"@acme/plugin-todo": "3f2a91c0d4e1"}',
    },
    {
      what: "a map to a number",
      text: '{"@acme/a": "v1", "@acme/b": 2}',
      message:
        '"@acme/b": invalid type: 2, expected the name of a version directory, such as {"@acme/plugin-todo": "3f2a91c0d4e1"}',
    },
  ])(
    "fails with BadConfig naming plugins.json when it is $what, before any setup",
    ({ text, message }) =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugin = counted();
        yield* writeFile(`${home}/state/plugins.json`, text);
        const exit = yield* Effect.exit(reportOf(home, [plugin.plugin]));
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit;
        // toStrictEqual does not compare an error's message.
        expect(
          failure instanceof Host.BadConfig && { file: failure.file, message: failure.message },
        ).toStrictEqual({ file: `${home}/state/plugins.json`, message });
        expect(plugin.setups()).toBe(0);
      }).pipe(Effect.scoped),
  );
});
