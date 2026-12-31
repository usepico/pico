import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CompactionApi } from "@usepico/compaction/api";
import { CompletionEntry, completionKind } from "@usepico/completion/api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { Actions, Plugin } from "@usepico/kernel-api";
import { ModelResult } from "@usepico/loop/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { ContextWindowUiApi } from "./api.ts";

const decodeResult = Schema.decodeUnknownOption(ModelResult);
const decodeCompletion = Schema.decodeUnknownOption(CompletionEntry);

export const contextWindowUi = Plugin.define(ContextWindowUiApi, {
  requires: [UiApi, ComposerUiApi, CompactionApi, TranscriptApi],
  setup: () =>
    Effect.succeed({
      cost: {
        run: ({ session }) =>
          Effect.gen(function* () {
            let total = 0;
            let requests = 0;
            let costed = true;
            let after: Seq | undefined;
            while (true) {
              const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
                session,
                where: { _tag: "In", field: "kind", values: ["model-result", completionKind] },
                ...(after === undefined ? {} : { after }),
              });
              for (const { kind, data } of entries) {
                const usage = (
                  kind === completionKind
                    ? Option.map(decodeCompletion(data), (entry) =>
                        "usage" in entry ? entry.usage : undefined,
                      )
                    : Option.map(decodeResult(data), (result) =>
                        result._tag === "Reply" ? result.usage : undefined,
                      )
                ).pipe(Option.getOrUndefined);
                if (usage === undefined) continue;
                requests += 1;
                if (usage.cost === undefined) costed = false;
                else total += usage.cost;
              }
              const last = entries.at(-1);
              if (last === undefined) break;
              after = last.seq;
            }
            return requests > 0 && costed ? total : null;
          }),
      },
    }),
});

export default contextWindowUi;
