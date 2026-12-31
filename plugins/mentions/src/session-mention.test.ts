import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SessionId, TranscriptApi, sessionMention } from "@usepico/transcript/api";
import { writeMention } from "./api.ts";
import { createSession, say, tempDir, userTexts, withKernel } from "../test/mentions.ts";

vi.setConfig({ testTimeout: 60_000 });

const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  return { dir, paths: { data: `${dir}/data`, user: `${dir}/user`, homedir: `${dir}/home` } };
});

const block = (name: string, type: string, body: string) =>
  `<mention name="${name}" type="${type}">\n${body}\n</mention>`;

describe("a message that mentions a session", () => {
  it.effect("gives a session's id, the same after the session is deleted", () =>
    Effect.gen(function* () {
      const { dir, paths } = yield* places;
      const other = "01KDVDNA006WS0A7AS7VS1T4TS";
      const session = writeMention({ label: "Harbor notes", type: sessionMention, id: other });
      const want = `See @Harbor notes\n\n${block("@Harbor notes", sessionMention, other)}`;
      const { bodies } = yield* withKernel(
        paths,
        [],
        Effect.gen(function* () {
          yield* createSession(dir);
          yield* Actions.call(TranscriptApi.actions.create, {
            id: SessionId.make(other),
            cwd: dir,
          });
          yield* say(1, `See ${session}`);
          yield* Actions.call(TranscriptApi.actions.delete, { session: SessionId.make(other) });
          yield* say(2, "later");
        }),
      );
      expect(userTexts(bodies[0])).toStrictEqual([want]);
      expect(userTexts(bodies[1])[0]).toBe(want);
    }),
  );

  it.effect("expands the marker of a session written out in full", () =>
    Effect.gen(function* () {
      const { dir, paths } = yield* places;
      const { bodies } = yield* withKernel(
        paths,
        [],
        Effect.gen(function* () {
          yield* createSession(dir);
          yield* say(1, "[@Harbor](mention:pico/transcript/session?id=01KDVDNA006WS0A7AS7VS1T4TS)");
        }),
      );
      expect(userTexts(bodies[0])).toStrictEqual([
        `@Harbor\n\n${block("@Harbor", "pico/transcript/session", "01KDVDNA006WS0A7AS7VS1T4TS")}`,
      ]);
    }),
  );

  const notAnswered = [
    [
      "an automation when pico/automation is not on",
      "[@a](mention:pico/automation/automation?id=acme%2Fci%2Fcheck)",
    ],
    [
      "a type pico/transcript does not own",
      "[@a](mention:pico/transcript/folder?id=01KDVDNA006WS0A7AS7VS1T4TS)",
    ],
    ["a session id that is no ULID", "[@a](mention:pico/transcript/session?id=harbor)"],
    [
      "a lower case session id",
      "[@a](mention:pico/transcript/session?id=01kdvdna006ws0a7as7vs1t4ts)",
    ],
    [
      "a session id with 25 characters",
      "[@a](mention:pico/transcript/session?id=01KDVDNA006WS0A7AS7VS1T4T)",
    ],
  ] as const;
  const control = "[@Harbor](mention:pico/transcript/session?id=01KDVDNA006WS0A7AS7VS1T4TS)";
  for (const [name, text] of notAnswered)
    it.effect(`leaves ${name} as it is, beside a session marker that is expanded`, () =>
      Effect.gen(function* () {
        const { dir, paths } = yield* places;
        const { bodies } = yield* withKernel(
          paths,
          [],
          Effect.gen(function* () {
            yield* createSession(dir);
            yield* say(1, `${control} ${text}`);
          }),
        );
        expect(userTexts(bodies[0])).toStrictEqual([
          `@Harbor ${text}\n\n${block("@Harbor", sessionMention, "01KDVDNA006WS0A7AS7VS1T4TS")}`,
        ]);
      }),
    );
});
