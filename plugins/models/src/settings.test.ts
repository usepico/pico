import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { modelsPlugin } from "@pico/plugin-models";
import { fakeModel, reply } from "../test/fake-model.ts";
import { authFile, startModels, tempDir, user } from "../test/models.ts";

// The options host decodes a plugin's settings with (packages/host/src/plan.ts).
const decoded = (table: unknown) =>
  Effect.gen(function* () {
    const schema = modelsPlugin().settings;
    if (schema === undefined) return yield* Effect.die("pico/models declares no settings");
    return yield* Effect.result(
      Schema.decodeUnknownEffect(schema, { onExcessProperty: "error", errors: "all" })(table),
    );
  });

// Sets HOME to home until the scope closes.
const homeVariable = (home: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env.HOME;
      Bun.env.HOME = home;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env.HOME;
        else Bun.env.HOME = before;
      }),
  );

describe("pico/models settings", () => {
  it.effect("take authFile alone, and refuse roles", () =>
    Effect.gen(function* () {
      expect(yield* decoded({})).toEqual(Result.succeed({}));
      expect(yield* decoded({ authFile: "/tmp/agent.db" })).toEqual(
        Result.succeed({ authFile: "/tmp/agent.db" }),
      );
      expect(Result.isFailure(yield* decoded({ roles: { main: "openai/gpt-5" } }))).toBe(true);
    }),
  );

  it.effect(
    "read omp's agent.db under the homedir, not under HOME, when authFile is not set, and authFile when it is",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const home = yield* tempDir;
        const variable = yield* tempDir;
        for (const [dir, key] of [
          [home, "sk-home-0123456789"],
          [variable, "sk-variable-0123456789"],
        ] as const) {
          yield* Effect.promise(() => Bun.write(`${dir}/.omp/agent/.keep`, ""));
          yield* authFile(`${dir}/.omp/agent`, { openai: key });
        }
        yield* homeVariable(variable);
        const elsewhere = yield* authFile(yield* tempDir, { openai: "sk-elsewhere-0123456789" });
        const model = { provider: "openai", model: "gpt-5" };
        const fromHome = yield* startModels({}, { fakeUrl: fake.url, homedir: home });
        const fromSetting = yield* startModels({ authFile: elsewhere }, { fakeUrl: fake.url });
        for (const models of [fromHome, fromSetting])
          expect(yield* models.reply({ model, messages: [user("Hi.")] })).toMatchObject({
            _tag: "Reply",
          });
        expect(fake.seen.map(({ headers }) => headers.get("authorization"))).toEqual([
          "Bearer sk-home-0123456789",
          "Bearer sk-elsewhere-0123456789",
        ]);
      }).pipe(Effect.scoped),
  );
});
