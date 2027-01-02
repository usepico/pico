import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { CompletionApi } from "@usepico/completion/api";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { diagramFences } from "@usepico/mermaid-ui/api";
import {
  assistantMessage,
  type Message,
  type ModelError,
  type ModelRef,
  textOf,
} from "@usepico/models/api";
import { BlockData, blockTypes } from "@usepico/markdown-ui/api";
import { Setting } from "@usepico/settings/api";
import type { SessionId } from "@usepico/transcript/api";
import { blocksOf } from "./blocks.ts";
import { notDrawn } from "./draw.ts";
import { askAgain, askCutOff, firstAsk, repairSystem } from "./repair-prompt.ts";
import { isRoot } from "./root.ts";
import { diagramModel } from "./settings.ts";
import { spliceFence } from "./splice.ts";

type Reply = typeof LoopApi.hooks.reply.value.Type;

const repairBudget = Duration.seconds(20);
export const repairTimeout = Duration.seconds(30);
const maxCalls = 3;

interface Failing {
  readonly part: number;
  readonly index: number;
  readonly text: string;
  readonly message: string;
  readonly where: string;
}

type Outcome =
  | { readonly _tag: "Fixed"; readonly text: string }
  | { readonly _tag: "GaveUp"; readonly reason: string };

const modelOf = (session: SessionId) =>
  Effect.gen(function* () {
    const chosen = yield* Setting.get(diagramModel);
    if (chosen !== null) return chosen;
    const own = yield* Actions.call(LoopApi.actions.model, { session });
    return "model" in own ? own.model : undefined;
  });

const codeOf = Schema.decodeUnknownOption(BlockData.code);

const firstFence = (said: string) =>
  Effect.map(blocksOf(said), (blocks) => {
    const diagram = diagramFences(blocks)[0];
    if (diagram !== undefined) return diagram;
    const code = blocks.find((block) => block.type === blockTypes.code);
    return code === undefined ? undefined : Option.getOrUndefined(codeOf(code.data))?.text;
  });

// What a warning may say of a failure: its tag, never its message, which can quote the diagram.
const modelFailure = (error: ModelError) =>
  `the model answered ${error._tag}${"status" in error && error.status !== undefined ? ` with status ${error.status}` : ""}`;

const causeKind = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  if (error instanceof ActionFailed) return `${error._tag} ${error.reason._tag}`;
  if (typeof error === "object" && error !== null && "_tag" in error) return String(error._tag);
  return "a defect";
};

const fix = (session: SessionId, model: ModelRef, failing: Failing) =>
  Effect.gen(function* () {
    let messages: ReadonlyArray<Message> = [
      { role: "user", parts: [{ type: "text", text: firstAsk(failing.text, failing.message) }] },
    ];
    let asked = failing.text;
    for (let call = 1; call <= maxCalls; call++) {
      const answer = yield* Actions.call(CompletionApi.actions.run, {
        session,
        purpose: "diagram",
        model,
        system: [repairSystem],
        messages,
      });
      if (answer._tag === "NoSession")
        return { _tag: "GaveUp", reason: "the session is gone" } as const;
      if (answer._tag === "Error")
        return { _tag: "GaveUp", reason: modelFailure(answer.error) } as const;
      const cutOff = answer.stop === "length";
      const text = cutOff ? undefined : yield* firstFence(textOf(answer.content));
      if (text === asked) return { _tag: "GaveUp", reason: "the model left it unchanged" } as const;
      asked = text ?? asked;
      const remaining = text === undefined ? undefined : yield* notDrawn(text);
      if (text !== undefined && remaining === undefined) return { _tag: "Fixed", text } as const;
      messages = [
        ...messages,
        assistantMessage(answer),
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: cutOff ? askCutOff : askAgain(text, remaining?.message ?? ""),
            },
          ],
        },
      ];
    }
    return { _tag: "GaveUp", reason: `${maxCalls} answers did not draw` } as const;
  }).pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.succeed<Outcome>({
          _tag: "GaveUp",
          reason: `the repair failed with ${causeKind(cause)}`,
        }),
    ),
  );

const keptAsWritten = (failing: Failing, reason: string) =>
  Effect.logWarning(`pico/mermaid kept a diagram as written (${failing.where}): ${reason}`);

const mentionsMermaid = (reply: Reply) =>
  reply.content.some((content) => content.type === "text" && /mermaid/iu.test(content.text));

const failingFences = (reply: Reply, failing: Array<Failing>) =>
  Effect.gen(function* () {
    for (const [part, content] of reply.content.entries()) {
      if (content.type !== "text" || !/mermaid/iu.test(content.text)) continue;
      for (const [index, text] of diagramFences(yield* blocksOf(content.text)).entries()) {
        const failed = text.trim() === "" ? undefined : yield* notDrawn(text);
        if (failed !== undefined) failing.push({ part, index, text, ...failed });
      }
    }
  });

const applied = (reply: Reply, all: ReadonlyArray<Failing>, fixed: ReadonlyMap<Failing, string>) =>
  Effect.gen(function* () {
    const content: Array<Reply["content"][number]> = [];
    for (const [part, each] of reply.content.entries()) {
      let text = each.type === "text" ? each.text : "";
      for (const failing of all) {
        const after = fixed.get(failing);
        if (failing.part !== part || after === undefined) continue;
        const spliced = yield* spliceFence(text, failing.index, after);
        if (spliced === undefined)
          yield* keptAsWritten(failing, "the fixed text does not fit the fence in the reply");
        else text = spliced;
      }
      content.push(each.type === "text" ? { ...each, text } : each);
    }
    return { ...reply, content };
  });

// Fixes each diagram of a root session's reply that pele cannot draw, all at once, within a budget that
// starts with the handler; a diagram that is not fixed in time keeps its text.
export const repairReply = (reply: Reply) =>
  Effect.gen(function* () {
    if (!mentionsMermaid(reply) || !(yield* isRoot(reply.session))) return reply;
    const failing: Array<Failing> = [];
    const fixed = new Map<Failing, string>();
    const settled = new Set<Failing>();
    const work = Effect.gen(function* () {
      yield* failingFences(reply, failing);
      if (failing.length === 0) return;
      yield* Effect.gen(function* () {
        const model = yield* modelOf(reply.session);
        yield* Effect.forEach(
          failing,
          (each) =>
            Effect.gen(function* () {
              const outcome: Outcome =
                model === undefined
                  ? { _tag: "GaveUp", reason: "the session has no model" }
                  : yield* fix(reply.session, model, each);
              settled.add(each);
              if (outcome._tag === "Fixed") fixed.set(each, outcome.text);
              else yield* keptAsWritten(each, outcome.reason);
            }),
          { concurrency: "unbounded", discard: true },
        );
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.forEach(
              failing.filter((each) => !settled.has(each)),
              (each) => keptAsWritten(each, `the repair failed with ${causeKind(cause)}`),
              { discard: true },
            ),
        ),
      );
    });
    const done = yield* work.pipe(Effect.timeoutOption(repairBudget));
    if (done._tag === "None")
      for (const each of failing)
        if (!settled.has(each))
          yield* keptAsWritten(each, `no answer in ${Duration.toSeconds(repairBudget)} seconds`);
    return fixed.size === 0 ? reply : yield* applied(reply, failing, fixed);
  });
