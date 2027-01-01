import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { CompletionApi, runRefusingTools } from "@usepico/completion/api";
import { textOf } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { AsideApi } from "./api.ts";
import { type AsideEntry, asideKind } from "./entry.ts";
import {
  askText,
  exchangeMessages,
  refusalText,
  shareText,
  tailMessages,
  userMessage,
} from "./prompt.ts";
import { exchangesOf } from "./thread.ts";
import { ThreadId } from "./thread-id.ts";
import { sessionWork } from "./session-work.ts";
import { threadLocks } from "./thread-lock.ts";

type Rendered = Exclude<typeof LoopApi.actions.render.output.Type, { readonly _tag: "NoSession" }>;

const converse = (
  session: SessionId,
  rendered: Rendered,
  exchanges: Parameters<typeof exchangeMessages>[1],
  last: string,
) =>
  runRefusingTools(
    {
      session,
      purpose: "aside",
      model: rendered.model,
      system: rendered.system,
      tools: rendered.tools,
      messages: [
        ...rendered.messages,
        ...tailMessages(rendered.tail),
        ...exchangeMessages(rendered.model, exchanges),
        userMessage(last),
      ],
      cacheKey: rendered.cacheKey,
    },
    refusalText,
  );

const write = (session: SessionId, aside: AsideEntry) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: asideKind, data: aside }],
  });

const noSessionOrThread = (session: SessionId) =>
  Effect.map(Actions.call(TranscriptApi.actions.session, { session }), (found) =>
    found === null ? ({ _tag: "NoSession" } as const) : ({ _tag: "NoThread" } as const),
  );

export const aside = Plugin.define(AsideApi, {
  requires: [CompletionApi, LoopApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const alone = threadLocks();
      const work = sessionWork();
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(work.stop(deleted.session), deleted),
        { stage: "extend" },
      );
      const onThread = <A, E, R>(
        session: SessionId,
        thread: ThreadId,
        effect: Effect.Effect<A, E, R>,
      ) => work.run(session, alone(`${session}/${thread}`, effect));
      return {
        ask: {
          run: ({ session, thread: given, question }) =>
            Effect.gen(function* () {
              const thread = given ?? ThreadId.make(yield* newUlid);
              return yield* onThread(
                session,
                thread,
                Effect.gen(function* () {
                  const exchanges = given === undefined ? [] : yield* exchangesOf(session, thread);
                  if (given !== undefined && exchanges.length === 0)
                    return yield* noSessionOrThread(session);
                  const rendered = yield* Actions.call(LoopApi.actions.render, { session });
                  if ("_tag" in rendered) return rendered;
                  const answer = yield* converse(session, rendered, exchanges, askText(question));
                  if (answer._tag === "NoSession") return answer;
                  const text = textOf(answer.content);
                  const written = yield* write(session, {
                    _tag: "Asked",
                    thread,
                    question,
                    answer: text,
                    through: rendered.through,
                  });
                  if (written._tag === "NoSession") return written;
                  return { _tag: "Answered", thread, answer: text } as const;
                }),
              );
            }),
        },
        share: {
          run: ({ session, thread, note }) =>
            onThread(
              session,
              thread,
              Effect.gen(function* () {
                const exchanges = yield* exchangesOf(session, thread);
                if (exchanges.length === 0) return yield* noSessionOrThread(session);
                const rendered = yield* Actions.call(LoopApi.actions.render, { session });
                if ("_tag" in rendered) return rendered;
                const answer = yield* converse(session, rendered, exchanges, shareText(note));
                if (answer._tag === "NoSession") return answer;
                const text = textOf(answer.content);
                if (text === "")
                  return yield* ActionFailed.failed(
                    "the model wrote no message to share, so nothing was sent",
                  );
                const input = yield* Actions.call(LoopApi.actions.notify, {
                  session,
                  id: InputId.make(yield* newUlid),
                  text,
                  start: rendered.through,
                });
                const written = yield* write(session, {
                  _tag: "Shared",
                  thread,
                  ...(note === undefined ? {} : { note }),
                  text,
                  input,
                });
                if (written._tag === "NoSession") return written;
                return { _tag: "Shared", text, input } as const;
              }),
            ),
        },
      };
    }),
});

export default aside;
