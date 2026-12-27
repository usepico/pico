import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { nextRequest, reply, text } from "@usepico/models/testing";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asTitles,
  client,
  made,
  run,
  S1,
  scriptedModels,
  settle,
  storedTitles,
} from "../test/titles.ts";

const lengths = (title: string) => [
  title.length,
  Array.from(title).length,
  [...new Intl.Segmenter().segment(title)].length,
];

// The title that is stored when the model answers with answer, or null when none is.
const titleFor = (answer: string) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* asTitles(
      models,
      Effect.gen(function* () {
        yield* made(S1);
        yield* client(S1, "Why does login time out?");
        yield* run(S1, ["The pool is full"]);
        yield* reply(yield* nextRequest(models), text(answer));
        yield* settle;
        const [entry] = yield* storedTitles(S1);
        return entry === undefined ? null : (entry.data as { title: string }).title;
      }),
    );
  }).pipe(Effect.scoped);

const requestFor = (message: string, answer: string, images = 0) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* asTitles(
      models,
      Effect.gen(function* () {
        yield* made(S1);
        yield* Actions.call(TranscriptApi.actions.write, {
          session: S1,
          entries: [
            {
              kind: "input",
              key: "01KDVDNC000000000000000095",
              data: {
                from: "pico/server",
                text: message,
                ...(images === 0
                  ? {}
                  : {
                      images: Array.from({ length: images }, () => ({
                        session: S1,
                        hash: "a".repeat(64),
                        mime: "image/png",
                        width: 1,
                        height: 1,
                      })),
                    }),
              },
            },
          ],
        });
        yield* run(S1, [answer]);
        const [sent] = (yield* nextRequest(models)).input.messages;
        const [part] = sent?.parts ?? [];
        return part?.type === "text" ? part.text : "";
      }),
    );
  }).pipe(Effect.scoped);

describe("the title a model's answer becomes", () => {
  it.effect("is the first line with text once quotes and Markdown around it are gone", () =>
    Effect.gen(function* () {
      for (const [answer, title] of [
        ['"Login timeouts"', "Login timeouts"],
        ["「登录超时」", "登录超时"],
        ["\n  \n## Login timeouts\nsecond line", "Login timeouts"],
        ["**Login timeouts**", "Login timeouts"],
        ["- Login timeouts", "Login timeouts"],
        ["> 1. Login timeouts", "Login timeouts"],
        ["```\nLogin timeouts\n```", "Login timeouts"],
        ["`Login timeouts`", "Login timeouts"],
        ['"# Login timeouts', "Login timeouts"],
        ['## "Login timeouts"', "Login timeouts"],
      ] as const)
        expect(yield* titleFor(answer), answer).toBe(title);
    }),
  );

  it.effect("leaves what is inside the line alone", () =>
    Effect.gen(function* () {
      for (const line of [
        "Why `snake_case` and *args* fail",
        "`a` and `b`",
        "Fix __init__ of user_name",
        'Rename "report"',
        "修复「登录」",
        '"a" and "b"',
        "'Tis the season",
        "‘Tis the season",
      ])
        expect(yield* titleFor(line)).toBe(line);
    }),
  );

  it.effect("is null for an answer without text", () =>
    Effect.gen(function* () {
      expect(yield* titleFor("  \n\t")).toBeNull();
      expect(yield* titleFor('""\n```\n```')).toBeNull();
    }),
  );

  it.effect(
    "is at most 60 characters however they are counted, and never ends in half an emoji",
    () =>
      Effect.gen(function* () {
        const fits = [
          ["a", 60],
          ["登", 60],
          ["🔑", 30],
          ["👨‍👩‍👧‍👦", 5],
          ["e\u0301", 30],
        ] as const;
        for (const [unit, count] of fits) {
          const title = yield* titleFor(`${unit.repeat(300)}\nsecond line`);
          expect(title, unit).toBe(unit.repeat(count));
          expect(Math.max(...lengths(title ?? ""))).toBeLessThanOrEqual(60);
        }
        expect(yield* titleFor("a".repeat(60))).toBe("a".repeat(60));
      }),
  );
});

describe("the request for a title", () => {
  it.effect("holds 2,000 characters of each message, cut between characters", () =>
    Effect.gen(function* () {
      const sent = yield* requestFor("🔑".repeat(3_000), "x".repeat(5_000));
      const [user, assistant] = [
        /<user-message>\n(.*)\n<\/user-message>/su,
        /<assistant-message>\n(.*)\n<\/assistant-message>/su,
      ].map((tag) => tag.exec(sent)?.[1] ?? "");
      expect(user?.length).toBe(2_000);
      expect(user?.isWellFormed()).toBe(true);
      expect(assistant?.length).toBe(2_000);
    }),
  );

  it.effect("says that a message of images only was one", () =>
    Effect.gen(function* () {
      expect(yield* requestFor(" \n", "Done", 1)).toContain("[The message was an image.]");
      expect(yield* requestFor("", "Done", 3)).toContain("[The message was 3 images.]");
    }),
  );
});
