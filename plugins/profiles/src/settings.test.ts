import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { profiles } from "@usepico/profiles";

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

// Decodes a pico.toml table with the options the host decodes settings with.
const decisionFor = (table: Readonly<Record<string, unknown>>) =>
  Effect.sync(() => {
    const decoded = SchemaParser.decodeResult(profiles.settings ?? Schema.Never, {
      onExcessProperty: "error",
      errors: "all",
    })(table);
    return Result.isSuccess(decoded)
      ? { _tag: "Start", settings: decoded.success }
      : {
          _tag: "Off",
          reason: `bad settings: ${formatter(decoded.failure)
            .issues.map(({ path, message }) => `${(path ?? []).map(String).join(".")}: ${message}`)
            .join("; ")}`,
        };
  });

describe("pico.toml settings of pico/profiles", () => {
  it.effect(
    "start it with no profiles or the profiles a table names, and turn it off for a profile name with / or none at all, for a pattern that is neither an action name nor a plugin name and /*, and for an off that names pico/profiles or no plugin",
    () =>
      Effect.gen(function* () {
        const off = (reason: string) => ({ _tag: "Off", reason: `bad settings: ${reason}` });
        const name = "Expected a profile name that is not empty and has no /";
        const pattern =
          "Expected an action name such as pico/files/read, or a plugin name and /* such as pico/shell/*";
        const named = {
          profiles: {
            worker: { deny: ["pico/shell/*"] },
            reviewer: {
              allow: ["pico/files/*"],
              deny: ["pico/files/write"],
              off: ["pico/fold", "acme/missing"],
            },
          },
        };
        const bad = ["pico/*/read", "pico/files*", "pico/*", "pico/files", "*"];
        const tables = [
          {},
          named,
          { profiles: { "acme/ro": {} } },
          { profiles: { "": {} } },
          ...bad.map((bad) => ({ profiles: { worker: { deny: [bad] } } })),
          { profiles: { worker: { allow: ["pico/Files/read"] } } },
          { profiles: { worker: { off: ["pico/fold", "pico/profiles"] } } },
          { profiles: { worker: { off: ["@usepico/fold"] } } },
        ];
        expect(yield* Effect.forEach(tables, decisionFor)).toStrictEqual([
          { _tag: "Start", settings: {} },
          { _tag: "Start", settings: named },
          off(`profiles.acme/ro: ${name}`),
          off(`profiles.: ${name}`),
          ...bad.map(() => off(`profiles.worker.deny.0: ${pattern}`)),
          off(`profiles.worker.allow.0: ${pattern}`),
          off(
            "profiles.worker.off.1: Expected a plugin name other than pico/profiles, which enforces allow and deny",
          ),
          off("profiles.worker.off.0: Expected a plugin name, <scope>/<name> in lowercase kebab"),
        ]);
      }),
  );
});

describe("pico/profiles", () => {
  it.effect("is off while pico/loop and pico/tools are off", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const paths = { data: dir, user: dir, homedir: dir };
      const booted = yield* Layer.build(
        Kernel.layer({ plugins: [{ definition: profiles, settings: {}, paths }] }),
      );
      expect(Context.get(booted, Kernel.PluginStatuses).map(({ status }) => status)).toStrictEqual([
        { _tag: "Off", reason: { _tag: "Requires", plugins: ["pico/loop", "pico/tools"] } },
      ]);
    }).pipe(Effect.scoped),
  );
});
