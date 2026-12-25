import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { FetchApi } from "@usepico/fetch/api";
import { Actions } from "@usepico/kernel-api";
import {
  converters,
  create,
  failureOf,
  html,
  kept,
  read,
  remove,
  S1,
  S2,
  site,
  tempDir,
  textOf,
  typed,
  until,
  withFetch,
  writeDownload,
} from "../test/fetch.ts";

const nested = `<html><body>${"<div>".repeat(100_000)}text</body></html>`;

describe("the files of pico/fetch", { timeout: 30_000 }, () => {
  it.effect(
    "are one per read, go when their session is deleted, while another session keeps its own, and a session without any is deleted too",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { at } = yield* site({ "/a.txt": typed("text/plain", "one") });
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            yield* create(S1);
            const texts = yield* Effect.all([textOf(`${at}/a.txt`), textOf(`${at}/a.txt`)], {
              concurrency: 2,
            });
            yield* read({ path: `${at}/a.txt`, session: S2 });
            const before = yield* kept(dir);
            yield* remove(S1);
            const after = yield* kept(dir);
            yield* create(S1);
            yield* remove(S1);
            return { texts, before, after };
          }),
        );
        const sessions = (names: ReadonlyArray<string>) => names.map((name) => name.split("/")[0]);
        expect(result.texts).toStrictEqual([`[${at}/a.txt]\n1:one`, `[${at}/a.txt]\n1:one`]);
        expect(sessions(result.before)).toStrictEqual([S1, S1, S2]);
        expect(sessions(result.after)).toStrictEqual([S2]);
      }).pipe(Effect.scoped),
  );

  it.effect("go with their session also when a page has one for all of its text", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const post = (text: string) => `<article><h2>Post</h2><p>${text}</p></article>`;
      const { at } = yield* site({
        "/thread": html(
          `<main>${post("How can I preserve the battery in winter?")}${post("Keep it indoors and charge it monthly.")}</main>`,
        ),
      });
      const { result } = yield* withFetch(
        dir,
        Effect.gen(function* () {
          yield* create(S1);
          yield* textOf(`${at}/thread`);
          const before = yield* kept(dir);
          yield* remove(S1);
          return { before, after: yield* kept(dir) };
        }),
      );
      expect(result.before).toHaveLength(2);
      expect(result.after).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stay gone when a download still under way outlives the delete, and a new session with that id keeps files again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const answer = Promise.withResolvers<Response>();
        const { at, requests } = yield* site({
          "/slow": () => answer.promise,
          "/a.txt": typed("text/plain", "one"),
        });
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            yield* create(S1);
            const late = yield* Effect.forkChild(failureOf(textOf(`${at}/slow`)));
            yield* until(
              Effect.sync(() => requests.length),
              (count) => count === 1,
            );
            yield* remove(S1);
            answer.resolve(new Response("late"));
            const failure = yield* Fiber.join(late);
            const left = yield* kept(dir);
            yield* create(S1);
            yield* textOf(`${at}/a.txt`);
            return { failure, left, again: (yield* kept(dir)).length };
          }),
        );
        expect(result).toStrictEqual({
          failure: `${at}/slow cannot be read: its session was deleted.`,
          left: [],
          again: 1,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("are not left by a read that is interrupted, and its converter is killed", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { at } = yield* site({ "/nested": html(nested) });
      const { result } = yield* withFetch(
        dir,
        Effect.gen(function* () {
          const reading = yield* Effect.forkChild(textOf(`${at}/nested`));
          yield* until(converters, (pids) => pids.length > 0);
          yield* Fiber.interrupt(reading);
          return { converters: yield* converters, files: yield* kept(dir) };
        }),
      );
      expect(result).toStrictEqual({ converters: [], files: [] });
    }).pipe(Effect.scoped),
  );

  it.effect("keep their URL, which may hold a key, out of the system's list of processes", () =>
    Effect.gen(function* () {
      const { at } = yield* site({ "/nested": html(nested) });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const reading = yield* Effect.forkChild(textOf(`${at}/nested?key=demo`));
          const [pid] = yield* until(converters, (pids) => pids.length > 0);
          const listed = Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(pid)]);
          yield* Fiber.interrupt(reading);
          return listed.stdout.toString();
        }),
      );
      expect(result).toContain(` html ${process.pid}`);
      expect(result).not.toContain("key=demo");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "of reads without a session are shared, and those older than an hour go at the next such read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const now = Date.now();
        yield* TestClock.setTime(now);
        yield* writeDownload(dir, "shared/old.txt", now - Duration.toMillis("61 minutes"));
        yield* writeDownload(dir, "shared/new.txt", now - Duration.toMillis("59 minutes"));
        yield* writeDownload(dir, `${S1}/old.txt`, now - Duration.toMillis("61 minutes"));
        const { at } = yield* site({ "/a": typed("text/plain", "one") });
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            yield* textOf(`${at}/a`);
            const untouched = (yield* kept(dir)).filter((name) => name.startsWith("shared"));
            yield* read({ path: `${at}/a` });
            yield* Actions.call(FetchApi.actions.read, {
              path: `${at}/a`,
              raw: false,
              session: "../../escaped",
            });
            return { untouched, files: yield* kept(dir) };
          }),
        );
        expect(result.untouched).toHaveLength(2);
        expect(result.files.map((name) => name.replace(/\/[0-9A-Z]{26}$/u, "/*"))).toStrictEqual([
          `${S1}/*`,
          `${S1}/old.txt`,
          "shared/*",
          "shared/*",
          "shared/new.txt",
        ]);
      }).pipe(Effect.scoped),
  );
});
