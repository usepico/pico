import { describe, expect, it } from "@effect/vitest";
import { render } from "pele";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { warningsInto } from "@usepico/kernel/testing";
import { completion } from "@usepico/completion";
import { ActionFailed, Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { assistantMessage } from "@usepico/models/api";
import { type ReplyOutput, replyWith } from "@usepico/models/testing";
import {
  answer,
  asMermaid,
  completionsIn,
  fable,
  I2,
  I3,
  nextRequest,
  R1,
  reply,
  runEnds,
  scriptedModels,
  start,
  storedReplies,
  text,
  until,
} from "../test/mermaid.ts";

const { interrupt, send } = LoopApi.actions;

const fence = (...lines: ReadonlyArray<string>) => ["```mermaid", ...lines, "```"].join("\n");
const broken = fence("flowchart TD", "  A[send (retry)] --> B[Done]");
const fixed = fence("flowchart TD", '  A["send (retry)"] --> B[Done]');
const original = `Flow:\n\n${broken}\n\nDone.`;
const repaired = `Flow:\n\n${fixed}\n\nDone.`;
const stillBroken = (lines: number) =>
  fence(
    "flowchart TD",
    "  A[send (retry)] --> B[Done",
    ...Array.from({ length: lines }, () => "  %%"),
  );

const brokenText = "flowchart TD\n  A[send (retry)] --> B[Done]";
const wrongText = "flowchart TD\n  A[send (retry)] --> B[Done";

const errorOf = (diagram: string) => {
  try {
    render(diagram, { links: false, images: false });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
};

const slow = fence("sequenceDiagram", "  A->>B: hi", "  garbage here");

const assistant = (said: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: said }],
});
const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });

const asked = (request: { readonly input: { readonly messages: ReadonlyArray<unknown> } }) =>
  JSON.stringify(request.input.messages);

// The reply of the session's first request is `said`; each repair request is answered by `answers`.
const repairing = (
  said: string,
  answers: ReadonlyArray<string>,
  options: Parameters<typeof asMermaid>[2] = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const warnings: Array<string> = [];
    const seen = yield* asMermaid(
      models,
      Effect.gen(function* () {
        yield* start();
        yield* answer(models, text(said));
        for (const each of answers) yield* answer(models, text(each));
        return yield* until(R1, runEnds(1));
      }),
      options,
    ).pipe(Effect.provide(warningsInto(warnings)));
    return { models, entries: seen, warnings };
  });

describe("a root session's reply", () => {
  it.effect(
    "is stored with only the broken line changed and the next request carries it, after one completion with the purpose diagram",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const extended: Array<ReadonlyArray<string>> = [];
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            const request = yield* nextRequest(models);
            yield* reply(request, text(`Fixed:\n\n${fixed}`));
            const entries = yield* until(R1, runEnds(1));
            yield* Actions.call(send, { session: R1, id: I2, text: "thanks" });
            return { entries, request, next: yield* nextRequest(models) };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.reply,
                (value) =>
                  Effect.sync(() => {
                    extended.push(
                      value.content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
                    );
                    return value;
                  }),
                { stage: "init" },
              ),
          },
        );
        expect(extended).toStrictEqual([[repaired]]);
        expect(storedReplies(seen.entries)).toStrictEqual([repaired]);
        expect(completionsIn(seen.entries)).toMatchObject([{ purpose: "diagram", model: fable }]);
        expect(asked(seen.request)).toContain("A[send (retry)] --> B[Done]");
        expect(asked(seen.request)).toContain("Parse error");
        expect(seen.next.input.messages).toStrictEqual([
          user("draw it"),
          assistant(repaired),
          user("thanks"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "makes no repair call for a reply without a mermaid fence or with fences that draw, and stores it byte for byte, while a broken fence in the next reply is asked once",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const plain = "No diagram here.\n\n```ts\nconst a = (1;\n```\n";
        const good = `Two:\n\n${fence("flowchart TD", "  A --> B")}\n\n${fence("sequenceDiagram", "  A->>B: hi")}\n`;
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(plain));
            yield* until(R1, runEnds(1));
            yield* Actions.call(send, { session: R1, id: I2, text: "again" });
            yield* answer(models, text(good));
            yield* until(R1, runEnds(2));
            const sentBefore = models.seen.length;
            yield* Actions.call(send, { session: R1, id: I3, text: "once more" });
            yield* answer(models, text(original));
            const request = yield* nextRequest(models);
            yield* reply(request, text(fixed));
            return { sentBefore, entries: yield* until(R1, runEnds(3)) };
          }),
        );
        expect(seen.sentBefore).toBe(2);
        expect(storedReplies(seen.entries)).toStrictEqual([plain, good, repaired]);
        expect(completionsIn(seen.entries)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fixes two broken fences with two requests that are out at the same time and leaves the fence that draws as it was",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const good = fence("flowchart TD", "  C --> D");
        const second = fence("flowchart TD", "  X[open (now)] --> Y");
        const secondFixed = fence("flowchart TD", '  X["open (now)"] --> Y');
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(`${broken}\n\n${good}\n\n${second}`));
            const a = yield* nextRequest(models);
            const b = yield* nextRequest(models);
            const forSecond = asked(a).includes("open (now)") ? a : b;
            const forFirst = forSecond === a ? b : a;
            yield* reply(forSecond, text(secondFixed));
            yield* reply(forFirst, text(fixed));
            return yield* until(R1, runEnds(1));
          }),
        );
        expect(storedReplies(seen)).toStrictEqual([`${fixed}\n\n${good}\n\n${secondFixed}`]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks again with the first answer and its error when it still does not draw, and stores the second answer after 2 calls",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const wrong = fence("flowchart TD", "  A[send (retry)] --> B[Done");
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            const first = yield* answer(models, text(`Try:\n\n${wrong}`));
            const second = yield* answer(models, text(fixed));
            return { first, second, entries: yield* until(R1, runEnds(1)) };
          }),
        );
        expect(seen.second.input.messages).toHaveLength(3);
        expect(seen.second.input.messages.slice(0, 2)).toStrictEqual([
          seen.first.input.messages[0],
          assistant(`Try:\n\n${wrong}`),
        ]);
        expect(errorOf(wrongText)).not.toBe(errorOf(brokenText));
        expect(seen.second.input.messages[2]).toStrictEqual(
          user(
            `That still fails to draw.\n\n${fence(...wrongText.split("\n"))}\n\nRenderer error:\n${errorOf(wrongText)}\n\nAnswer with the whole fixed diagram in one \`\`\`mermaid fence.`,
          ),
        );
        expect(storedReplies(seen.entries)).toStrictEqual([repaired]);
        expect(completionsIn(seen.entries)).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the reply as written with one warning that holds none of the diagram's words after 3 answers that do not draw",
    () =>
      Effect.gen(function* () {
        const { models, entries, warnings } = yield* repairing(original, [
          stillBroken(0),
          stillBroken(1),
          stillBroken(2),
        ]);
        expect(storedReplies(entries)).toStrictEqual([original]);
        expect(completionsIn(entries)).toHaveLength(3);
        expect(models.seen.filter(({ system }) => system?.[0]?.startsWith("You fix"))).toHaveLength(
          3,
        );
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("flowchart");
        expect(warnings[0]).not.toMatch(/retry|Done/u);
      }).pipe(Effect.scoped),
  );
});

describe("an answer with a diagram fence and another code block", () => {
  it.effect(
    "is read by its first mermaid fence, in a list item, and not by a later top-level text block that draws",
    () =>
      Effect.gen(function* () {
        const drawing = "```text\nflowchart TD\n  C --> D\n```";
        const nested = `- ${fixed.replaceAll("\n", "\n  ")}`;
        const { entries } = yield* repairing(original, [`${nested}\n\n${drawing}`]);
        expect(storedReplies(entries)).toStrictEqual([repaired]);
      }).pipe(Effect.scoped),
  );
});

describe("an answer that leaves the diagram as it was asked", () => {
  it.effect(
    "stops asking for that fence, stores the reply as written and warns once, when the first answer is the original text",
    () =>
      Effect.gen(function* () {
        const { models, entries, warnings } = yield* repairing(original, [broken]);
        expect(storedReplies(entries)).toStrictEqual([original]);
        expect(completionsIn(entries)).toHaveLength(1);
        expect(models.seen).toHaveLength(2);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("left it unchanged");
        expect(warnings[0]).not.toMatch(/retry|Done/u);
      }).pipe(Effect.scoped),
  );

  it.effect("stops asking when a later answer repeats the one before it", () =>
    Effect.gen(function* () {
      const { entries, warnings } = yield* repairing(original, [stillBroken(0), stillBroken(0)]);
      expect(storedReplies(entries)).toStrictEqual([original]);
      expect(completionsIn(entries)).toHaveLength(2);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("left it unchanged");
    }).pipe(Effect.scoped),
  );
});

describe("a repair that does not finish", () => {
  it.effect(
    "stores the reply as written 20 seconds after the hook began, and cancels the request that never answered",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            yield* nextRequest(models);
            yield* TestClock.adjust(19_999);
            yield* Effect.repeat(Effect.yieldNow, { times: 100 });
            const waiting = storedReplies(yield* until(R1, () => true));
            yield* TestClock.adjust(1);
            return { waiting, entries: yield* until(R1, runEnds(1)) };
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(seen.waiting).toStrictEqual([]);
        expect(storedReplies(seen.entries)).toStrictEqual([original]);
        expect(models.stopped).toHaveLength(1);
        expect(warnings).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a fence that was fixed in time when another one never answers", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(`${slow}\n\n${broken}`));
          const a = yield* nextRequest(models);
          const b = yield* nextRequest(models);
          const forBroken = asked(a).includes("retry") ? a : b;
          yield* reply(forBroken, text(fixed));
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          yield* TestClock.adjust(20_000);
          return yield* until(R1, runEnds(1));
        }),
      );
      expect(storedReplies(seen)).toStrictEqual([`${slow}\n\n${fixed}`]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stores the reply as written, with one warning, when the provider answers an error",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        const rejected: ReplyOutput = {
          _tag: "Error",
          model: fable,
          error: { _tag: "Rejected", message: `rejected: ${broken}`, status: 401 },
        };
        const entries = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            yield* answer(models, rejected);
            return yield* until(R1, runEnds(1));
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(storedReplies(entries)).toStrictEqual([original]);
        expect(models.seen).toHaveLength(2);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("Rejected");
        expect(warnings[0]).toContain("401");
        expect(warnings[0]).not.toMatch(/retry|Done|rejected/u);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores the reply at once as written when the session is interrupted during a repair, and cancels the repair request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            yield* nextRequest(models);
            yield* Actions.call(interrupt, { session: R1 });
            return yield* until(R1, runEnds(1));
          }),
        );
        expect(storedReplies(seen)).toStrictEqual([original]);
        expect(models.stopped).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores the reply as written, with one warning that names the failure and holds none of the diagram's words, when the repair call fails",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        const failing: typeof completion = {
          ...completion,
          setup: () =>
            Effect.map(completion.setup(), (handlers) => ({
              ...handlers,
              run: { run: () => ActionFailed.failed(`locked while asking about ${broken}`) },
            })),
        };
        const entries = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            return yield* until(R1, runEnds(1));
          }),
          { completion: failing },
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(storedReplies(entries)).toStrictEqual([original]);
        expect(models.seen).toHaveLength(1);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("ActionFailed");
        expect(warnings[0]).not.toMatch(/retry|Done|locked/u);
      }).pipe(Effect.scoped),
  );
});

const cut = (said: string): ReplyOutput => ({ ...text(said), stop: "length" });

describe("an answer that was cut off", () => {
  const open = '```mermaid\nflowchart TD\n  A["send (retry)"] --> B[Done]';
  const whole = fence("flowchart TD", '  A["send (retry)"] --> B[Done]', "  B --> C");

  it.effect(
    "is never the fix: the next request says so and the whole answer after it is stored after 2 calls",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(original));
            yield* answer(models, cut(open));
            const second = yield* answer(models, text(whole));
            return { second, entries: yield* until(R1, runEnds(1)) };
          }),
        );
        expect(storedReplies(seen.entries)).toStrictEqual([`Flow:\n\n${whole}\n\nDone.`]);
        expect(completionsIn(seen.entries)).toHaveLength(2);
        expect(asked(seen.second)).toContain("cut off");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the reply as written with one warning after 3 cut answers", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const models = yield* scriptedModels;
      const entries = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(original));
          for (let at = 0; at < 3; at++) yield* answer(models, cut(open));
          return yield* until(R1, runEnds(1));
        }),
      ).pipe(Effect.provide(warningsInto(warnings)));
      expect(storedReplies(entries)).toStrictEqual([original]);
      expect(completionsIn(entries)).toHaveLength(3);
      expect(warnings).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});

describe("the request after an answer that does not draw", () => {
  it.effect("holds that answer as the model gave it, with its thinking and native", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const wrong = fence("flowchart TD", "  A[send (retry)] --> B[Done");
      const first = replyWith(
        [
          { type: "thinking", text: "quote the label" },
          { type: "text", text: wrong },
        ],
        { signature: "abc" },
      );
      const seen = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(original));
          yield* answer(models, first);
          const second = yield* answer(models, text(fixed));
          yield* until(R1, runEnds(1));
          return second;
        }),
      );
      expect(seen.input.messages[1]).toStrictEqual(assistantMessage(first));
      expect(seen.input.messages[1]).toMatchObject({ native: { signature: "abc" } });
    }).pipe(Effect.scoped),
  );
});

describe("a mermaid fence with no text", () => {
  it.effect.each([
    ["empty", "```mermaid\n```"],
    ["blank", "```mermaid\n\n   \n```"],
  ])("is stored as written with no request and no warning when it is %s", ([, empty]) =>
    Effect.gen(function* () {
      const said = `Here:\n\n${empty}\n\nDone.`;
      const warnings: Array<string> = [];
      const models = yield* scriptedModels;
      const entries = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(said));
          return yield* until(R1, runEnds(1));
        }),
      ).pipe(Effect.provide(warningsInto(warnings)));
      expect(storedReplies(entries)).toStrictEqual([said]);
      expect(models.seen).toHaveLength(1);
      expect(warnings).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

describe("two identical broken fences", () => {
  it.effect("each get their own fix, in document order, whichever request finishes first", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const said = `${broken}\n\n${broken}`;
      const one = fence("flowchart TD", '  A["send (retry)"] --> B[Done]', "  B --> C");
      const two = fence("flowchart TD", '  A["send (retry)"] --> B[Done]', "  B --> D");
      const entries = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(said));
          const a = yield* nextRequest(models);
          const b = yield* nextRequest(models);
          yield* reply(b, text(two));
          yield* reply(a, text(one));
          return yield* until(R1, runEnds(1));
        }),
      );
      expect(storedReplies(entries)).toStrictEqual([`${one}\n\n${two}`]);
    }).pipe(Effect.scoped),
  );
});
