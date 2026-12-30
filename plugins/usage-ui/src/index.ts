import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actions, Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { Input, ModelResult } from "@usepico/loop/api";
import { addUsage, type Usage } from "@usepico/models/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { UsageUiApi } from "./api.ts";

const decodeResult = Schema.decodeUnknownOption(ModelResult);
const decodeInput = Schema.decodeUnknownOption(Input);

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const ofKind = (kind: string) => ({ _tag: "In", field: "kind", values: [kind] }) as const;

// The seq of the newest input a person sent before seq, which a notice is not.
const lastMessageBefore = (session: SessionId, seq: Seq) =>
  Effect.gen(function* () {
    let before = seq;
    while (true) {
      const { entries } = yield* read({
        session,
        where: ofKind("input"),
        order: "desc",
        before,
      });
      const sent = entries.find(({ data }) =>
        Option.exists(decodeInput(data), (input) => input.notice !== true),
      );
      if (sent !== undefined) return sent.seq;
      const oldest = entries.at(-1);
      if (oldest === undefined) return undefined;
      before = oldest.seq;
    }
  });

export const usageUi = Plugin.define(UsageUiApi, {
  requires: [UiApi, ConversationUiApi, TranscriptApi],
  setup: () =>
    Effect.succeed({
      usage: {
        run: ({ session, seq }) =>
          Effect.gen(function* () {
            const { entries: newest } = yield* read({
              session,
              where: ofKind("model-result"),
              order: "desc",
              before: Seq.make(seq + 1),
              limit: 1,
            });
            const own = newest[0]?.seq === seq ? decodeResult(newest[0].data) : Option.none();
            if (Option.isNone(own) || own.value._tag !== "Reply")
              return { _tag: "NotFound" } as const;
            const from = yield* lastMessageBefore(session, seq);
            let since: Usage | undefined;
            let after = from;
            while (true) {
              const { entries } = yield* read({
                session,
                where: ofKind("model-result"),
                before: Seq.make(seq + 1),
                ...(after === undefined ? {} : { after }),
              });
              for (const { data } of entries) {
                const result = decodeResult(data);
                if (Option.isSome(result) && result.value._tag === "Reply")
                  since =
                    since === undefined
                      ? result.value.usage
                      : addUsage(since, result.value.usage);
              }
              const last = entries.at(-1);
              if (last === undefined) break;
              after = last.seq;
            }
            return {
              _tag: "Found",
              model: own.value.model,
              usage: own.value.usage,
              since: since ?? own.value.usage,
            } as const;
          }),
      },
    }),
});

export default usageUi;
