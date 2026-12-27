import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";
import { newUlid } from "@usepico/ulid";
import { AskApi, AskData, askKind, type Question } from "./api.ts";
import { kindsRead, newestRewind, openAsk, standing } from "./open.ts";
import { answerInvalid, answerMessage, asked, invalid, refusals } from "./text.ts";

// scripts/release.ts writes ui.js beside this file, for the phone app.
const file = AbsolutePath.make(Bun.fileURLToPath(new URL("./ui.js", import.meta.url)));

const group: ToolGroup = {
  group: "ask",
  description: "Ask the user to decide something.",
  tools: [
    {
      tool: "ask",
      action: AskApi.actions.ask.name,
      resume: AskApi.actions.ask.name,
      mode: "eager",
      context: ["session", "call"],
    },
  ],
};

const pageSize = 100;

// Every ask, input and rewind of the session, in seq order.
const entriesOf = (session: SessionId) =>
  Effect.gen(function* () {
    const all: Array<Entry> = [];
    for (let after: Seq | undefined; ;) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        ...(after === undefined ? {} : { after }),
        where: { _tag: "In", field: "kind", values: kindsRead },
        limit: pageSize,
      });
      all.push(...entries);
      const last = entries.at(-1);
      if (last === undefined || entries.length < pageSize) return all;
      after = last.seq;
    }
  });

const problemWith = (questions: ReadonlyArray<Question>) => {
  if (questions.length === 0) return invalid.empty;
  for (const [at, { question, options = [] }] of questions.entries()) {
    if (question.trim() === "") return invalid.blankQuestion(at);
    const labels = new Set<string>();
    for (const [index, { label }] of options.entries()) {
      if (label.trim() === "") return invalid.blankLabel(at, index);
      if (labels.has(label)) return invalid.repeatedLabel(at, label);
      labels.add(label);
    }
  }
  return undefined;
};

const keyOf = /^(\d+):(.*)$/su;

// The id of the message that answers an ask, the same for every window that answers it until a
// rewind comes after the ask, so that pico/loop/send writes the answer once.
const answerId = (session: SessionId, ask: Seq, rewind: number) => {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const hash = new Bun.CryptoHasher("sha256").update(`${session}\0${ask}\0${rewind}`).digest();
  const chars = Array.from(hash.subarray(0, 26), (byte, at) =>
    alphabet.charAt(at === 0 ? byte % 8 : byte % 32),
  );
  return InputId.make(chars.join(""));
};

const decodeData = Schema.decodeUnknownOption(AskData);

// The ask this call stored before pico stopped, when neither its result nor the end of its run came
// after it. pico resumes a cut-off call only in the same run, so a later call that reuses the id
// stores a new ask.
const storedBy = (session: SessionId, call: string, entries: ReadonlyArray<Entry>) =>
  Effect.gen(function* () {
    const own = entries.flatMap((entry) => {
      const match = entry.kind === askKind && entry.key !== null ? keyOf.exec(entry.key) : null;
      return match?.[2] === call ? [{ entry, n: Number(match[1]) }] : [];
    });
    const latest = own.reduce<(typeof own)[number] | undefined>(
      (newest, each) => (newest === undefined || each.n > newest.n ? each : newest),
      undefined,
    );
    if (latest === undefined) return { next: 0, stored: undefined };
    const { entries: later } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      after: latest.entry.seq,
      where: { _tag: "In", field: "kind", values: ["tool-result", "run-end"] },
    });
    const answered = later.some(
      ({ kind, data }) =>
        kind === "run-end" || Schema.is(Schema.Struct({ call: Schema.Literal(call) }))(data),
    );
    return answered
      ? { next: latest.n + 1, stored: undefined }
      : {
          next: latest.n,
          stored: Option.map(decodeData(latest.entry.data), (data) => ({
            ...data,
            seq: latest.entry.seq,
          })).pipe(Option.getOrUndefined),
        };
  });

export const ask = Plugin.define(AskApi, {
  requires: [LoopApi, ToolsApi, TranscriptApi, UiApi, ConversationUiApi, ComposerUiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.bundles,
        (bundles) => Effect.succeed([...bundles, { plugin: AskApi.name, file }]),
        { stage: "extend" },
      );
      yield* Hooks.on(ToolsApi.hooks.register, (groups) => Effect.succeed([...groups, group]), {
        stage: "extend",
      });
      yield* Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) =>
          Effect.gen(function* () {
            const parent = yield* Actions.find(SessionsApi.actions.parent);
            if (Option.isNone(parent)) return value;
            const child = yield* parent.value({ session: value.session }).pipe(
              Effect.map((found) => found !== null),
              Effect.catchCause(() => Effect.succeed(true)),
            );
            return child
              ? { ...value, groups: value.groups.filter((each) => each.group !== group.group) }
              : value;
          }),
        { stage: "filter" },
      );
      return {
        ask: {
          run: ({ questions, session, call }) =>
            Effect.gen(function* () {
              const problem = problemWith(questions);
              if (problem !== undefined) return yield* ActionFailed.failed(problem);
              const id = call ?? (yield* newUlid);
              const entries = yield* entriesOf(session);
              const { next, stored } = yield* storedBy(session, id, entries);
              const replaced = stored?.replaced ?? openAsk(entries) !== null;
              if (stored === undefined) {
                const written = yield* Actions.call(TranscriptApi.actions.write, {
                  session,
                  entries: [{ kind: askKind, key: `${next}:${id}`, data: { questions, replaced } }],
                });
                if (written._tag === "NoSession")
                  return yield* ActionFailed.failed(`Session ${session} does not exist.`);
              }
              const result = replaced ? `${asked.stored}${asked.replaced}` : asked.stored;
              // A repeat after a restart finds its ask already answered or replaced: waiting now
              // would end the run that reads the answer.
              if (stored !== undefined && openAsk(entries)?.seq !== stored.seq) return result;
              yield* Actions.call(LoopApi.actions["wait-for-user"], { session });
              return result;
            }),
        },
        answer: {
          run: ({ session, ask: seq, answers }) =>
            Effect.gen(function* () {
              if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
                return { _tag: "NoSession" } as const;
              const entries = yield* entriesOf(session);
              const id = answerId(session, seq, newestRewind(entries, seq));
              const state = standing(entries, seq, id);
              if (state._tag === "Closed") {
                const sent = entries.find(({ kind, key }) => kind === "input" && key === id);
                return state.reason === "answered" && sent !== undefined
                  ? ({ _tag: "Sent", seq: sent.seq } as const)
                  : ({
                      _tag: "Refused",
                      reason: state.reason,
                      message: refusals[state.reason],
                    } as const);
              }
              const { questions } = state.ask;
              if (answers.length !== questions.length)
                return yield* ActionFailed.failed(
                  answerInvalid.count(answers.length, questions.length),
                );
              for (const [at, answer] of answers.entries()) {
                const pick = answer?.pick;
                if (
                  pick !== undefined &&
                  !(questions[at]?.options ?? []).some(({ label }) => label === pick)
                )
                  return yield* ActionFailed.failed(answerInvalid.unknownPick(at, pick));
              }
              if (
                answers.every(
                  (answer) =>
                    answer === null ||
                    (answer.pick === undefined && (answer.text ?? "").trim() === ""),
                )
              )
                return yield* ActionFailed.failed(answerInvalid.empty);
              const sent = yield* Actions.call(LoopApi.actions.send, {
                session,
                id,
                text: answerMessage(questions, answers),
              });
              return sent._tag === "NoSession"
                ? ({ _tag: "NoSession" } as const)
                : ({ _tag: "Sent", seq: sent.seq } as const);
            }),
        },
      };
    }),
});

export default ask;
