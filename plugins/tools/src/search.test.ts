import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { called, said } from "@usepico/pi-providers/testing";
import {
  ask,
  KitApi,
  kitPlugin,
  mailPlugin,
  runEnds,
  S1,
  todoPlugin,
  toolResults,
  until,
  withKernel,
} from "../test/tools.ts";

// acme/kit's count runs as a deferred tool named mail, and its hang as two equal tools.
const kitGroup = {
  group: "kit",
  description: "Odd jobs.",
  tools: [
    { tool: "mail", action: KitApi.actions.count.name, mode: "deferred" },
    { tool: "hang_b", action: KitApi.actions.hang.name, mode: "deferred" },
    { tool: "hang_a", action: KitApi.actions.hang.name, mode: "deferred" },
  ],
} as const;

// Searches for each query in one reply, and answers each search's text by its query.
const searched = (queries: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const kit = yield* kitPlugin([kitGroup]);
    const { result } = yield* withKernel(
      [queries.map((query, at) => called(`call_${at}`, "tool_search", { query })), [said("好")]],
      [todoPlugin().definition, mailPlugin(), kit.definition],
      Effect.andThen(ask("找工具"), until(S1, runEnds(1))),
    );
    const answers = toolResults(result);
    return new Map(queries.map((query, at) => [query, answers[at]]));
  });

const names = (answer: unknown) =>
  typeof answer === "object" && answer !== null && "text" in answer
    ? [...String(answer.text).matchAll(/^(\S+) \(acme\//gmu)].map(([, name]) => name)
    : [];

describe("tool_search", () => {
  it.effect(
    "ranks deferred tools by BM25, at most 5 with each one's schema, the tool named by the query first and ties by name, and answers No match. when no term matches",
    () =>
      Effect.gen(function* () {
        const answers = yield* searched([
          "mail finished",
          " MAIL ",
          "stopped",
          "acme",
          "Archive",
          "printer",
          "title",
          "before",
          "kit todos",
        ]);
        // finished is in one tool, mail in four, and mail_list has it four times.
        expect(names(answers.get("mail finished"))[0]).toBe("todo_archive");
        expect(names(answers.get(" MAIL "))).toStrictEqual([
          "mail",
          "mail_list",
          "mail_send",
          "mail_archive",
        ]);
        expect(names(answers.get("stopped"))).toStrictEqual(["hang_a", "hang_b"]);
        expect(names(answers.get("before"))).toStrictEqual(["mail_archive"]);
        // kit is in three tools, twice in each; todos is in two, once in each.
        expect(names(answers.get("kit todos"))).toStrictEqual([
          "todo_archive",
          "hang_a",
          "hang_b",
          "todo_list",
          "mail",
        ]);
        expect(names(answers.get("acme"))).toHaveLength(5);
        expect(answers.get("Archive")).toStrictEqual({
          call: "call_4",
          failed: false,
          text: [
            "todo_archive (acme/todo/archive): Archive finished todos.",
            '{"type":"object","additionalProperties":false}',
            "",
            "mail_archive (acme/mail/archive): Archive mail threads older than a date.",
            '{"type":"object","properties":{"before":{"type":"string"}},"required":["before"],"additionalProperties":false}',
          ].join("\n"),
        });
        expect(answers.get("printer")).toStrictEqual({
          call: "call_5",
          failed: false,
          text: "No match.",
        });
        // Only the eager todo_add has title.
        expect(answers.get("title")).toStrictEqual({
          call: "call_6",
          failed: false,
          text: "No match.",
        });
      }).pipe(Effect.scoped),
  );
});
