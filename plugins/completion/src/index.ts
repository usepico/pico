import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { type RequestRecord, recordsFromEntries, StatsApi } from "@usepico/stats/api";
import { CompletionApi } from "./api.ts";
import { CompletionEntry, completionKind } from "./entry.ts";

const decodeCompletion = Schema.decodeUnknownOption(CompletionEntry);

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
      const writes = new Set<Fiber.Fiber<unknown, unknown>>();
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
          writes.add(writing);
          writing.addObserver(() => writes.delete(writing));
          return yield* Fiber.join(writing);
        });
      yield* Hooks.on(
        StatsApi.hooks.sources,
        (all) =>
          Effect.succeed([
            ...all,
            { kind: "request", action: CompletionApi.actions.requests.name },
          ]),
        { stage: "extend" },
      );
      return {
        requests: {
          run: ({ after }) =>
            Effect.gen(function* () {
              yield* Fiber.awaitAll([...writes]);
              return yield* recordsFromEntries<RequestRecord>(
                completionKind,
                after,
                ({ session, at, data }) =>
                  Effect.succeed(
                    Option.match(decodeCompletion(data), {
                      onNone: () => undefined,
                      onSome: (entry) => {
                        const common = {
                          session,
                          startedAt: entry.startedAt ?? null,
                          at,
                          purpose: entry.purpose,
                          model: entry.model,
                        };
                        return "usage" in entry
                          ? { ...common, usage: entry.usage, error: null }
                          : { ...common, usage: null, error: entry.error._tag };
                      },
                    }),
                  ),
              );
            }),
        },
        run: {
          run: ({ session, purpose, ...request }) =>
            Effect.gen(function* () {
              const found = yield* Actions.call(TranscriptApi.actions.session, { session });
              if (found === null) return noSession;
              const startedAt = yield* Clock.currentTimeMillis;
              const answer = yield* Actions.call(ModelsApi.actions.reply, request);
              const written = yield* record(
                session,
                answer._tag === "Reply"
                  ? { purpose, model: answer.model, usage: answer.usage, startedAt }
                  : { purpose, model: answer.model, error: answer.error, startedAt },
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
