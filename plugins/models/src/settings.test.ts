import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { modelsPlugin } from "@pico/plugin-models";

// The options host decodes a plugin's settings with (packages/host/src/plan.ts).
const decoded = (table: unknown) =>
  Effect.gen(function* () {
    const schema = modelsPlugin().settings;
    if (schema === undefined) return yield* Effect.die("pico/models declares no settings");
    return yield* Schema.decodeUnknownEffect(schema, { onExcessProperty: "error", errors: "all" })(
      table,
    ).pipe(Effect.mapError((error) => error.message));
  });

const refusal = (table: unknown) =>
  Effect.map(Effect.result(decoded(table)), (result) =>
    Result.isFailure(result) ? result.failure : "decoded",
  );

const main = "github-copilot/claude-opus-5.5#high";

describe("pico/models settings", () => {
  it.effect("take main alone; every other role is optional", () =>
    Effect.gen(function* () {
      expect(yield* decoded({ roles: { main } })).toEqual({
        roles: { main: { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" } },
      });
      expect(
        yield* decoded({
          authFile: "/tmp/agent.db",
          roles: {
            main,
            small: "github-copilot/gpt-6-luna",
            reviewer: "github-copilot/gpt-6-astra#low",
          },
        }),
      ).toEqual({
        authFile: "/tmp/agent.db",
        roles: {
          main: { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" },
          small: { provider: "github-copilot", model: "gpt-6-luna" },
          reviewer: { provider: "github-copilot", model: "gpt-6-astra", effort: "low" },
        },
      });
    }),
  );

  it.effect("refuse a table without main, naming the setting to write", () =>
    Effect.gen(function* () {
      const write =
        'role main has no model; set main = "<provider>/<model>#<effort>" in [plugins."pico/models".roles]';
      expect(yield* refusal({})).toBe(`${write}\n  at ["roles"]`);
      expect(yield* refusal({ roles: { small: "github-copilot/gpt-6-luna" } })).toBe(
        `${write}\n  at ["roles"]["main"]`,
      );
    }),
  );

  it.effect(
    "refuse any role, custom ones too, that names a model or effort the catalog lacks",
    () =>
      Effect.gen(function* () {
        expect(yield* refusal({ roles: { main, reviewer: "github-copilot/no-such-model" } })).toBe(
          'the model catalog has no github-copilot/no-such-model\n  at ["roles"]["reviewer"]',
        );
        expect(yield* refusal({ roles: { main: "github-copilot/gpt-6-luna#ultra" } })).toBe(
          'effort ultra is not supported by github-copilot/gpt-6-luna; supported efforts: low, medium, high, xhigh, max\n  at ["roles"]["main"]',
        );
        expect(yield* refusal({ roles: { main, small: "no-such-provider/x" } })).toBe(
          'the model catalog has no provider no-such-provider\n  at ["roles"]["small"]',
        );
        expect(yield* refusal({ roles: { main, reviewer: "cursor/claude-4-sonnet" } })).toBe(
          'pico/models does not support cursor/claude-4-sonnet: pi-ai reaches Cursor over its own HTTP/2 connection, which pico/models cannot watch, so one call could send more than one request\n  at ["roles"]["reviewer"]',
        );
        expect(yield* refusal({ roles: { main: "openai/text-embedding-3-large" } })).toBe(
          'pico/models does not support openai/text-embedding-3-large: pi-ai has no chat request for api openai-embeddings\n  at ["roles"]["main"]',
        );
        expect(yield* refusal({ roles: { main: "claude-opus-5.5" } })).toBe(
          'claude-opus-5.5 is not a model; write it as <provider>/<model> or <provider>/<model>#<effort>\n  at ["roles"]["main"]',
        );
      }),
  );
});
