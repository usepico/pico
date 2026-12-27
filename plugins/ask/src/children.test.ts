import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { sessions } from "@usepico/sessions";
import { SessionsApi } from "@usepico/sessions/api";
import { ToolsApi } from "@usepico/tools/api";
import {
  asUi,
  calls,
  nextRequest,
  questions,
  reply,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
} from "../test/ask.ts";

const toolNames = (request: {
  readonly input: { readonly tools?: ReadonlyArray<{ readonly name: string }> | undefined };
}) => (request.input.tools ?? []).map(({ name }) => name);

const input = { questions: [{ question: "Which?" }] };

// Spawns a child of S1 and answers its first request, then answers the parent's next one.
const spawned = (models: Effect.Success<typeof scriptedModels>, cwd: string) =>
  Effect.gen(function* () {
    const parentRequest = yield* nextRequest(models);
    yield* reply(
      parentRequest,
      calls("session_spawn", { prompt: "Say ok", cwd } as never, "call_1"),
    );
    const childRequest = yield* nextRequest(models);
    yield* reply(childRequest, text("ok"));
    const afterSpawn = yield* nextRequest(models);
    yield* reply(afterSpawn, text("done"));
    return { parentRequest, childRequest };
  });

describe("a child session", () => {
  it.effect(
    "gets no ask tool in its request and pico/tools/run refuses it there, while its parent has the tool and runs it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            const { parentRequest, childRequest } = yield* spawned(models, dir);
            const child = String(childRequest.input.cacheKey);
            const run = (session: string) =>
              Effect.flip(
                Actions.call(ToolsApi.actions.run, {
                  session: session as never,
                  cwd: dir,
                  name: "ask",
                  input,
                }),
              ).pipe(Effect.map((failure) => String(failure.message)));
            const parent = yield* Actions.call(ToolsApi.actions.run, {
              session: S1,
              cwd: dir,
              name: "ask",
              input,
            });
            return { parentRequest, childRequest, child, parent, refused: yield* run(child) };
          }),
        );
        expect(toolNames(seen.parentRequest)).toContain("ask");
        expect(seen.childRequest.input.cacheKey).not.toBe(S1);
        expect(toolNames(seen.childRequest)).not.toContain("ask");
        expect(toolNames(seen.childRequest)).toContain("jobs");
        expect(seen.parent).toContain("Asked.");
        expect(seen.refused).toContain("No tool ask.");
      }).pipe(Effect.scoped),
  );

  it.effect("has the tool in every session while pico/sessions is off", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          return yield* nextRequest(models);
        }),
        { sessions: false },
      );
      expect(toolNames(request)).toContain("ask");
    }).pipe(Effect.scoped),
  );

  it.effect("loses the tool when pico/sessions cannot say whether the session is a child", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const failing: typeof sessions = {
        ...sessions,
        setup: (settings) =>
          Effect.map(sessions.setup(settings), (handlers) => ({
            ...handlers,
            parent: { run: () => ActionFailed.failed("sessions.db is locked") },
          })),
      };
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          return yield* nextRequest(models);
        }),
        { sessions: failing },
      );
      expect(toolNames(request)).not.toContain("ask");
      expect(SessionsApi.actions.parent.name).toBe("pico/sessions/parent");
    }).pipe(Effect.scoped),
  );
});
