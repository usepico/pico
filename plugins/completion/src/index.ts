import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import { Actions, type HandlerServices, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { Hooks } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { CompletionApi } from "./api.ts";
import { type CompletionEntry, completionKind } from "./entry.ts";

const noSession = { _tag: "NoSession" } as const;

type WriteServices = HandlerServices | Uses<typeof TranscriptApi.name>;

export const completion = Plugin.define(CompletionApi, {
  requires: [ModelsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const unparented = yield* Deferred.make<Context.Context<WriteServices>>();
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<WriteServices>(), (services) =>
            Effect.asVoid(Deferred.succeed(unparented, services)),
          ),
        { stage: "init" },
      );
      // The kernel stops the calls made under a call when its caller leaves; this write runs under none.
      const record = (session: SessionId, data: CompletionEntry) =>
        Effect.gen(function* () {
          const services = yield* Deferred.await(unparented);
          const writing = yield* Effect.forkIn(
            Effect.provideContext(
              Actions.call(TranscriptApi.actions.write, {
                session,
                entries: [{ kind: completionKind, data }],
              }),
              services,
            ),
            scope,
          );
          return yield* Fiber.join(writing);
        });
      return {
        run: {
          run: ({ session, purpose, ...request }) =>
            Effect.gen(function* () {
              const found = yield* Actions.call(TranscriptApi.actions.session, { session });
              if (found === null) return noSession;
              const answer = yield* Actions.call(ModelsApi.actions.reply, request);
              const written = yield* record(
                session,
                answer._tag === "Reply"
                  ? { purpose, model: answer.model, usage: answer.usage }
                  : { purpose, model: answer.model, error: answer.error },
              );
              if (written._tag === "NoSession") return noSession;
              if (written._tag !== "Written")
                return yield* Effect.die(
                  "the transcript refused a completion entry that has no key",
                );
              return answer;
            }),
        },
      };
    }),
});

export default completion;
