// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { click, settled } from "@usepico/composer-ui/testing";
import { ConversationUi, type Row } from "@usepico/conversation-ui/api";
import { Seq } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";
import {
  argumentsOf,
  blocksOf,
  clickText,
  nameOf,
  daemonDouble,
  entry,
  idle,
  reply,
  rowsOf,
  said,
  show,
  stepsOf,
} from "../test/conversation.ts";
import { s1, s1Stored } from "@usepico/conversation-ui/testing";

describe("the content of a conversation's batches", () => {
  it.effect(
    "shows a tool's argument beside its name once the content of its batch is there, and nothing before",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(s1Stored);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length > 0);
        yield* daemon.answering.close;
        clickText(element, "Worked for 5s");
        yield* settled(() => stepsOf(element).length > 0);
        expect(argumentsOf(element)).toStrictEqual(["", ""]);
        yield* daemon.answering.open;
        yield* settled(() => argumentsOf(element)[0] !== "");
        expect(argumentsOf(element)).toStrictEqual(["INPUT-4", "INPUT-6"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fetches the content of a batch when it opens, of that batch only and once, and says Loading… in a row opened before the content is there",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(s1Stored);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length > 0);
        yield* idle;
        expect(daemon.asked).toStrictEqual([]);
        yield* daemon.answering.close;

        clickText(element, "Worked for 5s");
        yield* settled(() => stepsOf(element).length > 0);
        expect(stepsOf(element)).toStrictEqual(["Thinking", "bash", "read"]);
        clickText(element, "bash");
        clickText(element, "read");
        clickText(element, "Thinking");
        yield* settled(() => blocksOf(element).length === 5);
        expect(blocksOf(element)).toStrictEqual([
          "Thought: Loading…",
          "Input: Loading…",
          "Result: Loading…",
          "Input: Loading…",
          "Result: Loading…",
        ]);

        yield* daemon.answering.open;
        const whole = [
          "Thought: THINK-4",
          'Input: {\n  "command": "INPUT-4"\n}',
          "Result: OUT-5",
          'Output: {\n  "o": "OUTPUT-5"\n}',
          'Input: {\n  "path": "INPUT-6"\n}',
          "Result: Failed: OUT-7",
        ];
        yield* settled(() => blocksOf(element).length === whole.length);
        expect(blocksOf(element)).toStrictEqual(whole);

        clickText(element, "Worked for 5s");
        yield* settled(() => stepsOf(element).length === 0);
        clickText(element, "Worked for 5s");
        yield* settled(() => stepsOf(element).length > 0);
        clickText(element, "bash");
        yield* settled(() => blocksOf(element).length > 0);
        expect(blocksOf(element)).toStrictEqual(whole.slice(1, 4));
        yield* idle;
        expect(daemon.asked).toStrictEqual([{ session: s1, seqs: [4, 5, 6, 7] }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fetches a tool result that arrives while its batch is open, and nothing for a batch that is closed",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const call = reply(1_000, [
          { type: "call", id: "call-1", name: "bash", input: { command: "ls" } },
        ]);
        const answered = entry(
          s1,
          "tool-result",
          { call: "call-1", failed: false, text: "a.ts" },
          null,
          2_000,
        );
        const thought = reply(3_000, [{ type: "thinking", text: "next" }]);
        yield* daemon.commit([said("go"), call]);
        const { element } = yield* show(daemon, s1);
        const steps = '[data-type="pico/conversation-ui/steps"] button';
        yield* settled(() => element.querySelector(steps) !== null);
        click(element, steps);
        yield* settled(() => stepsOf(element).length > 0);
        clickText(element, "bash");
        yield* settled(() => blocksOf(element)[0]?.includes("ls") === true);
        expect(blocksOf(element)[1]).toBe("Result: No result yet");

        yield* daemon.commit([answered]);
        yield* settled(() => blocksOf(element)[1] === "Result: a.ts");
        expect(blocksOf(element)[1]).toBe("Result: a.ts");
        const asked = [
          { session: s1, seqs: [call.seq] },
          { session: s1, seqs: [answered.seq] },
        ];
        expect(daemon.asked).toStrictEqual(asked);

        click(element, steps);
        yield* settled(() => stepsOf(element).length === 0);
        yield* daemon.commit([thought]);
        yield* idle;
        expect(daemon.asked).toStrictEqual(asked);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the content of a call and of its result when the result arrives while the call's content is still loading",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go"),
          reply(1_000, [{ type: "call", id: "call-1", name: "bash", input: { command: "ls" } }]),
        ]);
        yield* daemon.answering.close;
        const { element } = yield* show(daemon, s1);
        const steps = '[data-type="pico/conversation-ui/steps"] button';
        yield* settled(() => element.querySelector(steps) !== null);
        click(element, steps);
        yield* settled(() => stepsOf(element).length > 0);
        clickText(element, "bash");
        yield* settled(() => blocksOf(element)[0] === "Input: Loading…");
        expect(blocksOf(element)).toStrictEqual(["Input: Loading…", "Result: No result yet"]);

        yield* daemon.commit([
          entry(s1, "tool-result", { call: "call-1", failed: false, text: "a.ts" }, null, 2_000),
        ]);
        yield* settled(() => blocksOf(element)[1] === "Result: Loading…");
        expect(blocksOf(element)).toStrictEqual(["Input: Loading…", "Result: Loading…"]);

        yield* daemon.answering.open;
        const whole = ['Input: {\n  "command": "ls"\n}', "Result: a.ts"];
        yield* settled(() => whole.every((block) => blocksOf(element).includes(block)));
        expect(blocksOf(element)).toStrictEqual(whole);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the conversation and says once in a batch opened while pico/server is down that its content waits for it, then loads the content once it is back, and keeps what it had fetched",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(s1Stored);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length > 0);
        clickText(element, "Worked for 5s");
        yield* settled(() => daemon.asked.length === 1);
        yield* idle;
        const rows = rowsOf(element).length;

        yield* daemon.disconnect;
        clickText(element, "Worked for 3s");
        yield* settled(() => stepsOf(element).length === 5);
        expect(stepsOf(element)).toStrictEqual(["Thinking", "bash", "read", "Thinking", "bash"]);
        const waiting = () => element.textContent?.split("Available when connected to pico").length;
        yield* settled(() => waiting() === 2);
        expect(waiting()).toBe(2);
        const last = [...element.querySelectorAll("button")].findLast(
          (button) => nameOf(button) === "bash",
        );
        last?.click();
        yield* settled(() => blocksOf(element).length > 0);
        expect(blocksOf(element)).toStrictEqual(["Input: Not loaded", "Result: Not loaded"]);
        expect(rowsOf(element)).toHaveLength(rows);

        yield* daemon.reconnect;
        yield* settled(() => blocksOf(element)[1] === "Result: OUT-15");
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "command": "INPUT-14"\n}',
          "Result: OUT-15",
        ]);
        expect(waiting()).toBe(1);
        expect(rowsOf(element)).toHaveLength(rows);
        yield* idle;
        expect(daemon.asked.map(({ seqs }) => seqs)).toStrictEqual([
          [4, 5, 6, 7],
          [14, 15],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("says why the content of a batch could not be loaded, and Retry asks again", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(s1Stored);
      const { element } = yield* show(daemon, s1);
      yield* settled(() => rowsOf(element).length > 0);
      const alert = () => element.querySelector('[role="alert"]')?.textContent;
      yield* daemon.failLoadNext("the disk is full");
      clickText(element, "Worked for 3s");
      yield* settled(() => alert() !== undefined);
      expect(alert()).toBe("The content could not be loaded: the disk is full");
      clickText(element, "bash");
      yield* settled(() => blocksOf(element).length > 0);
      expect(blocksOf(element)).toStrictEqual(["Input: Not loaded", "Result: Not loaded"]);

      clickText(element, "Retry");
      yield* settled(() => blocksOf(element)[1] === "Result: OUT-15");
      expect(blocksOf(element)[1]).toBe("Result: OUT-15");
      expect(alert()).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes back that the content of a batch could not be loaded once the request of another batch that shares the entry brought it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go"),
          reply(1_000, [
            { type: "call", id: "call-1", name: "bash", input: { command: "ls" } },
            { type: "text", text: "between" },
            { type: "call", id: "call-2", name: "read", input: { path: "a.ts" } },
          ]),
          said("next", 2_000),
        ]);
        const { element } = yield* show(daemon, s1);
        const batches = () =>
          [
            ...element.querySelectorAll('[data-type="pico/conversation-ui/steps"] > * > button'),
          ].map((button) => button as unknown as { click: () => void });
        yield* settled(() => batches().length === 2);
        const alerts = () => element.querySelectorAll('[role="alert"]').length;
        yield* daemon.failLoadNext("the disk is full");
        batches()[0]?.click();
        yield* settled(() => alerts() === 1);
        expect(alerts()).toBe(1);

        batches()[1]?.click();
        yield* settled(() => alerts() === 0);
        expect(alerts()).toBe(0);
        clickText(element, "bash");
        yield* settled(() => blocksOf(element).length > 0);
        expect(blocksOf(element)[0]).toBe('Input: {\n  "command": "ls"\n}');
        yield* idle;
        expect(daemon.asked).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the rows a rewind does not hide when another plugin's handler hides those before it, and gives that handler a batch's content once the batch is open",
    () =>
      Effect.gen(function* () {
        const thoughts: Array<Schema.Json> = [];
        const rewindUi = UiPlugin.define(UiPlugin.api("acme/rewind-ui", {}), {
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) => {
              const second = rows.find(({ seqs }) => seqs.includes(Seq.make(14)));
              if (second !== undefined) {
                const { items } = second.data as { readonly items: ReadonlyArray<Row> };
                thoughts.push(items[0]?.data ?? null);
              }
              const [hidden] = rows.flatMap(({ seqs: [at], data }) => {
                const seed = data as { readonly kind?: string; readonly data?: Schema.Json };
                if (at === undefined || seed.kind !== "rewind") return [];
                return [{ from: (seed.data as { readonly after: number }).after + 1, to: at }];
              });
              return rows.filter(
                ({ seqs }) =>
                  hidden === undefined ||
                  !seqs.some((seq) => hidden.from <= seq && seq <= hidden.to),
              );
            }),
          ],
        });
        const daemon = yield* daemonDouble;
        yield* daemon.commit(s1Stored);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* settled(() => rowsOf(element).length > 0);
        expect(rowsOf(element)).toStrictEqual([
          'pico/conversation-ui/entry: acme/todo: {"items":["a"]}',
          "pico/conversation-ui/user: User again",
          "pico/conversation-ui/steps: Worked for 3s",
          "pico/conversation-ui/assistant: Agent done two",
        ]);
        expect(thoughts.at(-1)).toStrictEqual({});
        clickText(element, "Worked for 3s");
        yield* settled(() => daemon.asked.length === 1);
        yield* idle;
        expect(thoughts.at(-1)).toStrictEqual({ text: "" });
      }).pipe(Effect.scoped),
  );
});
