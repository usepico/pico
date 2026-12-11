import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import {
  authFile,
  contextOf,
  copilotKey,
  otherSession,
  session,
  startModels,
  tempDir,
  loadedContext,
} from "../test/plugin-host.ts";

const mainRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };
const lunaRef = { provider: "github-copilot", model: "gpt-6-luna" };
const main = "github-copilot/claude-opus-5.5#high";

const withModels = (roles: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, { "github-copilot": copilotKey });
    const models = yield* startModels({ authFile: file, roles }, { fakeUrl: fake.url });
    return { fake, models };
  });

const badRequest = JSON.stringify({ error: { message: "bad request" } });

const sentModel = (body: unknown) =>
  typeof body === "object" && body !== null && "model" in body ? body.model : undefined;

describe("models_complete", () => {
  it.effect("asks main's model for an unset small role, and answers which model it used", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* withModels({ main });
      fake.answer([
        reply([{ type: "text", text: "A short title" }], {
          input: 3,
          output: 4,
          cacheRead: 0,
          cacheWrite: 0,
        }),
      ]);
      expect(yield* models.complete({ model: "small", prompt: "Title this." })).toEqual({
        text: "A short title",
        model: mainRef,
        usage: { input: 3, output: 4, cacheRead: 0, cacheWrite: 0 },
      });
      expect(fake.seen.map(({ path, body }) => [path, sentModel(body)])).toEqual([
        ["/v1/messages", "claude-opus-5.5"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["small", "reviewer", "smal"])(
    "asks the model of role %s when it is set, and main's model when it is not",
    (role) =>
      Effect.gen(function* () {
        const set = yield* withModels({ main, [role]: "github-copilot/gpt-6-luna" });
        set.fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(yield* set.models.complete({ model: role, prompt: "Hi." })).toMatchObject({
          model: lunaRef,
        });
        const unset = yield* withModels({ main, other: "github-copilot/gpt-6-luna" });
        unset.fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(yield* unset.models.complete({ model: role, prompt: "Hi." })).toMatchObject({
          model: mainRef,
        });
        expect(
          [...set.fake.seen, ...unset.fake.seen].map(({ path, body }) => [path, sentModel(body)]),
        ).toEqual([
          ["/responses", "gpt-6-luna"],
          ["/v1/messages", "claude-opus-5.5"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks an explicit model, and refuses as invalid input one the catalog lacks or pico/models does not support",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* withModels({ main });
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(
          yield* models.complete({ model: "github-copilot/gpt-6-luna", prompt: "Hi." }),
        ).toMatchObject({ text: "Hello.", model: lunaRef });
        for (const [model, message] of [
          ["github-copilot/no-such-model", "the model catalog has no github-copilot/no-such-model"],
          [
            "cursor/claude-4-sonnet",
            "pico/models does not support cursor/claude-4-sonnet: pi-ai reaches Cursor over its own HTTP/2 connection, which pico/models cannot watch, so one call could send more than one request",
          ],
        ] as const) {
          const complete = yield* Effect.result(models.complete({ model, prompt: "Hi." }));
          const select = yield* Effect.result(models.select(session, { model }));
          for (const refused of [complete, select]) {
            expect(Result.isFailure(refused) && refused.failure).toMatchObject({
              _tag: "SchemaError",
            });
            expect(Result.isFailure(refused) && String(refused.failure)).toContain(message);
          }
        }
        expect(fake.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["toString", "constructor", "__proto__", "hasOwnProperty"])(
    "takes main's model for an unset role named %s, in models_complete and models_select",
    (role) =>
      Effect.gen(function* () {
        const { fake, models } = yield* withModels({ main });
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(yield* models.complete({ model: role, prompt: "Hi." })).toMatchObject({
          model: mainRef,
        });
        expect(yield* models.select(session, { model: role })).toEqual(mainRef);
        expect((yield* models.init(loadedContext())).model).toEqual(mainRef);
      }).pipe(Effect.scoped),
  );

  it.effect("answers a failed call with its failure after one request, on no other model", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* withModels({ main, small: "github-copilot/gpt-6-luna" });
      fake.answer([status(400, {}, badRequest)]);
      const failed = yield* Effect.flip(models.complete({ model: "small", prompt: "Title this." }));
      expect(failed).toMatchObject({ _tag: "ActionFailed" });
      expect(fake.seen.map(({ body }) => sentModel(body))).toEqual(["gpt-6-luna"]);
    }).pipe(Effect.scoped),
  );
});

describe("a session's model", () => {
  it.effect("is main's model when the session first loads, and stays when main changes", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const file = yield* authFile(dir, { "github-copilot": copilotKey });
      const data = `${dir}/models`;
      const first = yield* Effect.scoped(
        Effect.flatMap(startModels({ authFile: file, roles: { main } }, { dir: data }), (models) =>
          models.init(contextOf(lunaRef, [])),
        ),
      );
      expect(first.model).toEqual(mainRef);
      const later = yield* startModels(
        { authFile: file, roles: { main: "github-copilot/gpt-6-luna" } },
        { dir: data },
      );
      const loaded = loadedContext();
      expect((yield* later.init(loaded)).model).toEqual(mainRef);
      const fresh = loadedContext([], [], otherSession);
      expect((yield* later.init(fresh)).model).toEqual(lunaRef);
    }).pipe(Effect.scoped),
  );

  it.effect("is the choice stored in models.db in the plugin's data dir", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const file = yield* authFile(dir, { "github-copilot": copilotKey });
      const data = `${dir}/models`;
      yield* Effect.scoped(startModels({ authFile: file, roles: { main } }, { dir: data }));
      yield* Effect.sync(() => {
        const db = new Database(`${data}/models.db`, { create: false });
        db.run("INSERT INTO choices (session, provider, model, effort) VALUES (?, ?, ?, NULL)", [
          session,
          lunaRef.provider,
          lunaRef.model,
        ]);
        db.close();
      });
      const models = yield* startModels({ authFile: file, roles: { main } }, { dir: data });
      expect((yield* models.init(loadedContext())).model).toEqual(lunaRef);
    }).pipe(Effect.scoped),
  );

  it.effect("changes with models_select, which evicts the session", () =>
    Effect.gen(function* () {
      const { models } = yield* withModels({ main });
      const loaded = loadedContext();
      expect(yield* models.select(session, { model: "github-copilot/gpt-6-luna" })).toEqual(
        lunaRef,
      );
      expect((yield* models.init(loaded)).model).toEqual(lunaRef);
      expect(yield* models.select(session, { model: "reviewer" })).toEqual(mainRef);
      expect((yield* models.init(loaded)).model).toEqual(mainRef);
      expect(models.evicted).toEqual([session, session]);
      yield* Effect.flip(models.select(session, { model: "github-copilot/nope" }));
      expect((yield* models.init(loaded)).model).toEqual(mainRef);
      expect(models.evicted).toEqual([session, session]);
    }).pipe(Effect.scoped),
  );
});
