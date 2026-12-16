import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import { profiles } from "@usepico/profiles";

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

// Decodes a pico.toml table with the options the host decodes settings with.
const decisionFor = (table: Readonly<Record<string, unknown>>) =>
  Effect.sync(() => {
    const decoded = SchemaParser.decodeUnknownResult(profiles.settings ?? Schema.Never, {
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
  it.effect("start it with no profiles, or with the profiles a table names", () =>
    Effect.gen(function* () {
      expect(yield* decisionFor({})).toStrictEqual({ _tag: "Start", settings: {} });
      const table = {
        profiles: {
          worker: { deny: ["pico/shell/*"] },
          reviewer: { allow: ["pico/files/*"], deny: ["pico/files/write"] },
        },
      };
      expect(yield* decisionFor(table)).toStrictEqual({ _tag: "Start", settings: table });
    }),
  );

  it.effect(
    "turn it off for a profile name with / or none at all, and for a pattern that is neither an action name nor a plugin name and /*",
    () =>
      Effect.gen(function* () {
        const off = (reason: string) => ({ _tag: "Off", reason: `bad settings: ${reason}` });
        const pattern =
          "Expected an action name such as pico/files/read, or a plugin name and /* such as pico/shell/*";
        expect(yield* decisionFor({ profiles: { "acme/ro": {} } })).toStrictEqual(
          off("profiles.acme/ro: Expected a profile name that is not empty and has no /"),
        );
        expect(yield* decisionFor({ profiles: { "": {} } })).toStrictEqual(
          off("profiles.: Expected a profile name that is not empty and has no /"),
        );
        for (const bad of ["pico/*/read", "pico/files*", "pico/*", "pico/files", "*"])
          expect(yield* decisionFor({ profiles: { worker: { deny: [bad] } } })).toStrictEqual(
            off(`profiles.worker.deny.0: ${pattern}`),
          );
        expect(
          yield* decisionFor({ profiles: { worker: { allow: ["pico/Files/read"] } } }),
        ).toStrictEqual(off(`profiles.worker.allow.0: ${pattern}`));
      }),
  );
});
