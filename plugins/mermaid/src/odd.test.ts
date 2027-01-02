import { describe, expect, it } from "@effect/vitest";
import { tmpdir } from "node:os";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { SessionsApi } from "@usepico/sessions/api";
import {
  answer,
  blocksOf,
  asMermaid,
  completionsIn,
  fable,
  nextRequest,
  parsing,
  R1,
  readAll,
  reply,
  runEnds,
  scriptedModels,
  start,
  storedReplies,
  text,
  until,
} from "../test/mermaid.ts";

const bad = "  A[send (retry)] --> B";
const good = '  A["send (retry)"] --> B';
const answered = (line: string) => `Fixed:\n\n\`\`\`mermaid\nflowchart TD\n${line}\n\`\`\``;

const blanked = (blocks: Parameters<typeof mapDiagramFences>[0]) =>
  mapDiagramFences(blocks, () => "");

// A reply that holds one broken fence, what the model answers, and the reply it should be stored as.
const cases: ReadonlyArray<{
  readonly name: string;
  readonly said: string;
  readonly answer: string;
  readonly stored: string;
  readonly fences: ReadonlyArray<string>;
}> = [
  {
    name: "a ~~~mermaid fence",
    said: `Flow:\n\n~~~mermaid\nflowchart TD\n${bad}\n~~~\n\nDone.`,
    answer: answered(good),
    stored: `Flow:\n\n~~~mermaid\nflowchart TD\n${good}\n~~~\n\nDone.`,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "a Mermaid fence with an info string",
    said: `\`\`\`Mermaid title\nflowchart TD\n${bad}\n\`\`\``,
    answer: answered(good),
    stored: `\`\`\`Mermaid title\nflowchart TD\n${good}\n\`\`\``,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "a fence in a list item",
    said: `- step\n\n  \`\`\`mermaid\n  flowchart TD\n  ${bad}\n  \`\`\`\n\nDone.`,
    answer: answered(good),
    stored: `- step\n\n  \`\`\`mermaid\n  flowchart TD\n  ${good}\n  \`\`\`\n\nDone.`,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "a fence in a blockquote",
    said: `> \`\`\`mermaid\n> flowchart TD\n> ${bad}\n> \`\`\``,
    answer: answered(good),
    stored: `> \`\`\`mermaid\n> flowchart TD\n> ${good}\n> \`\`\``,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "a fence at the end without its closing line",
    said: `Flow:\n\n\`\`\`mermaid\nflowchart TD\n${bad}`,
    answer: answered(good),
    stored: `Flow:\n\n\`\`\`mermaid\nflowchart TD\n${good}`,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "CRLF text",
    said: `Flow:\r\n\r\n\`\`\`mermaid\r\nflowchart TD\r\n${bad}\r\n\`\`\`\r\n\r\nDone.`,
    answer: answered(good),
    stored: `Flow:\r\n\r\n\`\`\`mermaid\r\nflowchart TD\r\n${good}\r\n\`\`\`\r\n\r\nDone.`,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "an answer in a four-backtick fence that holds three backticks in a label",
    said: `Flow:\n\n\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\`\n\nDone.`,
    answer: `\`\`\`\`mermaid\nflowchart TD\n  A["send \`\`\` retry"] --> B\n\`\`\`\``,
    stored: `Flow:\n\n\`\`\`mermaid\nflowchart TD\n  A["send \`\`\` retry"] --> B\n\`\`\`\n\nDone.`,
    fences: ['flowchart TD\n  A["send ``` retry"] --> B'],
  },
  {
    name: "a fence in a list item whose lines are indented with tabs",
    said: "before\n\n- ```mermaid\n\tflowchart TD\n\t\tA[send (retry)] --> B[Done]\n\t```\n\nafter",
    answer: 'Fixed:\n\n```mermaid\n  flowchart TD\n      A["send (retry)"] --> B[Done]\n```',
    stored:
      'before\n\n- ```mermaid\n\tflowchart TD\n\t\tA["send (retry)"] --> B[Done]\n\t```\n\nafter',
    fences: ['  flowchart TD\n      A["send (retry)"] --> B[Done]'],
  },
  {
    name: "a fence in a blockquote whose line starts with a tab",
    said: "before\n\n> ```mermaid\n> flowchart TD\n> \tA[send (retry)] --> B[Done]\n> ```\n\nafter",
    answer: answered('  A["send (retry)"] --> B[Done]'),
    stored:
      'before\n\n> ```mermaid\n> flowchart TD\n> \tA["send (retry)"] --> B[Done]\n> ```\n\nafter',
    fences: ['flowchart TD\n  A["send (retry)"] --> B[Done]'],
  },
  {
    name: "a fence indented two spaces whose lines are indented one and four",
    said: "  ```mermaid\n flowchart TD\n    A[send (retry)] --> B\n  ```",
    answer: answered('  A["send (retry)"] --> B'),
    stored: '  ```mermaid\n flowchart TD\n    A["send (retry)"] --> B\n  ```',
    fences: ['flowchart TD\n  A["send (retry)"] --> B'],
  },
  {
    name: "a ~~~MERMAID fence in a reply that has no lowercase mermaid",
    said: `Flow:\n\n~~~MERMAID\nflowchart TD\n${bad}\n~~~`,
    answer: answered(good),
    stored: `Flow:\n\n~~~MERMAID\nflowchart TD\n${good}\n~~~`,
    fences: [`flowchart TD\n${good}`],
  },
  {
    name: "a fence whose last line is blank, which the answer keeps",
    said: `\`\`\`mermaid\nflowchart TD\n${bad}\n\n\`\`\``,
    answer: `\`\`\`mermaid\nflowchart TD\n${good}\n\n\`\`\``,
    stored: `\`\`\`mermaid\nflowchart TD\n${good}\n\n\`\`\``,
    fences: [`flowchart TD\n${good}\n`],
  },
];

describe("a reply with an odd fence", () => {
  for (const each of cases)
    it.effect(`with ${each.name} is read by markdown-ui as the same blocks around the fence`, () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const read = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(each.said));
            yield* answer(models, text(each.answer));
            const [stored = ""] = storedReplies(yield* until(R1, runEnds(1)));
            return { stored, blocks: yield* blocksOf(stored), said: yield* blocksOf(each.said) };
          }),
        ).pipe(Effect.provide(warningsInto([])));
        expect(read.stored).toBe(each.stored);
        expect(blanked(read.blocks)).toStrictEqual(blanked(read.said));
        expect(diagramFences(read.blocks)).toStrictEqual(each.fences);
      }).pipe(Effect.scoped),
    );

  it.effect(
    "with a mermaid fence inside a longer markdown fence is stored as written, with no repair call",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const said = `\`\`\`\`markdown\n\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\`\n\`\`\`\``;
        const entries = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(said));
            return yield* until(R1, runEnds(1));
          }),
        );
        expect(storedReplies(entries)).toStrictEqual([said]);
        expect(models.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with two identical broken fences fixes each once, and the other one alone when one answer fails",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const one = `\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\``;
        const fixedOne = `\`\`\`mermaid\nflowchart TD\n${good}\n\`\`\``;
        const entries = yield* asMermaid(
          models,
          Effect.gen(function* () {
            yield* start();
            yield* answer(models, text(`${one}\n\n${one}`));
            const a = yield* nextRequest(models);
            const b = yield* nextRequest(models);
            yield* reply(a, text(fixedOne));
            yield* reply(b, text(fixedOne));
            return yield* until(R1, runEnds(1));
          }),
        );
        expect(storedReplies(entries)).toStrictEqual([`${fixedOne}\n\n${fixedOne}`]);
      }).pipe(Effect.scoped),
  );
});

describe("a child session's reply", () => {
  const broken = `Flow:\n\n\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\``;

  it.effect("is stored byte for byte with no repair call", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
            prompt: "Say ok",
            cwd: tmpdir(),
            session: R1,
          });
          if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
          const requests = [yield* nextRequest(models), yield* nextRequest(models)];
          const forChild = requests.find(({ input }) =>
            JSON.stringify(input.messages).includes("Say ok"),
          );
          if (forChild === undefined) return yield* Effect.die("no request for the child");
          yield* reply(forChild, text(broken));
          const entries = yield* until(spawned.session, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          return { entries, sent: models.seen.length };
        }),
      );
      expect(storedReplies(seen.entries)).toStrictEqual([broken]);
      expect(seen.sent).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("is not parsed by pico/markdown-ui before it is stored", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      let parsed = 0;
      const counting: typeof parsing = {
        ...parsing,
        setup: () =>
          Effect.map(parsing.setup(), (handlers) => ({
            ...handlers,
            parse: {
              run: (...args: Parameters<typeof handlers.parse.run>) => {
                parsed++;
                return handlers.parse.run(...args);
              },
            },
          })),
      };
      yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
            prompt: "Say ok",
            cwd: tmpdir(),
            session: R1,
          });
          if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
          const requests = [yield* nextRequest(models), yield* nextRequest(models)];
          const forChild = requests.find(({ input }) =>
            JSON.stringify(input.messages).includes("Say ok"),
          );
          if (forChild === undefined) return yield* Effect.die("no request for the child");
          yield* reply(forChild, text(broken));
          yield* until(spawned.session, runEnds(1));
        }),
        { markdown: counting },
      );
      expect(parsed).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("is repaired when pico/sessions is off", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(broken));
          yield* answer(models, text(answered(good)));
          return yield* until(R1, runEnds(1));
        }),
        { sessions: undefined },
      );
      expect(storedReplies(entries)).toStrictEqual([
        `Flow:\n\n\`\`\`mermaid\nflowchart TD\n${good}\n\`\`\``,
      ]);
      expect(completionsIn(entries)).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});

describe("the diagram repair model setting", () => {
  it.effect("names the model the repair request asks, and none asks the session's own", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const chosen = { provider: "acme", model: "small", effort: "low" } as const;
      const seen = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(`\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\``));
          const repair = yield* answer(models, text(answered(good)));
          yield* until(R1, runEnds(1));
          return repair.input.model;
        }),
        { model: chosen },
      );
      expect(seen).toStrictEqual(chosen);
    }).pipe(Effect.scoped),
  );

  it.effect("with no setting asks the session's own model", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asMermaid(
        models,
        Effect.gen(function* () {
          yield* start();
          yield* answer(models, text(`\`\`\`mermaid\nflowchart TD\n${bad}\n\`\`\``));
          const repair = yield* answer(models, text(answered(good)));
          yield* until(R1, runEnds(1));
          return { model: repair.input.model, entries: yield* readAll(R1) };
        }),
      );
      expect(seen.model).toStrictEqual(fable);
    }).pipe(Effect.scoped),
  );
});
