import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import {
  S2,
  converters,
  failureOf,
  html,
  kept,
  redirect,
  shownText,
  site,
  tempDir,
  textOf,
  typed,
  until,
  withFetch,
} from "../test/fetch.ts";

// Indented, each of its 20,000 numbers takes a line of 4,000 characters.
const deep = `${"[".repeat(2000)}${"1,".repeat(20_000)}1${"]".repeat(2000)}`;
const nested = `<html><body>${"<div>".repeat(100_000)}text</body></html>`;

// DNS allows a label 63 characters, so the system refuses this host without asking a server.
const unresolvable = "a".repeat(64);

describe("a read of a URL that fails", { timeout: 30_000 }, () => {
  it.effect(
    "names the URL and the reason, keeps no file, and the next read works once the server does",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        let broken = true;
        let cancelled = 0;
        const oversized = (status: number) => () => {
          let megabytes = 0;
          return new Response(
            new ReadableStream({
              pull: (controller) => {
                if (megabytes++ === 64) controller.close();
                else controller.enqueue(new Uint8Array(1024 * 1024));
              },
              cancel: () => {
                cancelled++;
              },
            }),
            { status },
          );
        };
        const { at, requests } = yield* site({
          "/500": () => new Response(broken ? "secret" : "well", { status: broken ? 500 : 200 }),
          "/large": typed("text/plain", new Uint8Array(10 * 1024 * 1024 + 1)),
          "/oversized": oversized(200),
          "/oversized-503": oversized(503),
          "/loop": redirect("/loop"),
          "/to-404": redirect("/404"),
          "/to-file": redirect("file:///etc/hosts"),
          "/to-ftp": redirect("ftp://127.0.0.1/x"),
          "/no-location": () => new Response(null, { status: 304 }),
        });
        const closed = (yield* Effect.scoped(site({}))).at;
        const paths = [
          "404",
          "500",
          "large",
          "oversized",
          "oversized-503",
          "to-404",
          "to-file",
          "to-ftp",
          "no-location",
        ];
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            const failures = yield* Effect.forEach(paths, (path) =>
              failureOf(textOf(`${at}/${path}`)),
            );
            yield* until(
              Effect.sync(() => cancelled),
              (count) => count === 2,
            );
            const asked = requests.length;
            const loop = yield* failureOf(textOf(`${at}/loop`));
            const looped = requests.length - asked;
            const others = yield* Effect.forEach(
              [`${closed}/x`, `http://${unresolvable}/x`, "http://", "https://a b/"],
              (url) => failureOf(textOf(url)),
            );
            const files = yield* kept(dir);
            broken = false;
            return { failures, loop, looped, others, files, next: yield* shownText(`${at}/500`) };
          }),
        );
        const large = "it sent more than 10 MB, the most one read downloads.";
        expect(result.failures).toStrictEqual([
          `${at}/404 cannot be read: it answered HTTP 404.`,
          `${at}/500 cannot be read: it answered HTTP 500.`,
          `${at}/large cannot be read: ${large}`,
          `${at}/oversized cannot be read: ${large}`,
          `${at}/oversized-503 cannot be read: it answered HTTP 503.`,
          `${at}/to-404 cannot be read: it redirected to ${at}/404, which answered HTTP 404.`,
          `${at}/to-file cannot be read: it redirected to file:///etc/hosts, which is not an http or https URL.`,
          `${at}/to-ftp cannot be read: it redirected to ftp://127.0.0.1/x, which is not an http or https URL.`,
          `${at}/no-location cannot be read: it answered HTTP 304.`,
        ]);
        expect(result.loop).toBe(
          `${at}/loop cannot be read: it redirected to ${at}/loop, which redirected again, after 10 redirects.`,
        );
        expect(result.looped).toBe(11);
        expect(result.others).toStrictEqual([
          expect.stringMatching(
            new RegExp(
              `^${closed}/x cannot be read: it did not answer in full: .*ECONNREFUSED.*\\.$`,
              "u",
            ),
          ),
          expect.stringMatching(
            new RegExp(
              `^http://${unresolvable}/x cannot be read: it did not answer in full: .*${unresolvable}\\.$`,
              "u",
            ),
          ),
          "http:// is not a valid URL.",
          "https://a b/ is not a valid URL.",
        ]);
        expect(result.files).toStrictEqual([]);
        expect(result.next).toBe("well");
      }).pipe(Effect.scoped),
  );

  it.effect("names the 30 seconds an answer, or the rest of one, did not come in", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { at, requests } = yield* site({
        "/silent": () => new Promise<Response>(() => undefined),
        "/stalled": () =>
          new Response(
            new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array(9)) }),
          ),
        "/to-silent": redirect("/silent"),
      });
      const { result } = yield* withFetch(
        dir,
        Effect.gen(function* () {
          const reads = yield* Effect.forEach(["silent", "stalled", "to-silent"], (path) =>
            Effect.forkChild(failureOf(textOf(`${at}/${path}`))),
          );
          yield* until(
            Effect.sync(() => requests.length),
            (count) => count === 4,
          );
          yield* TestClock.adjust(Duration.seconds(30));
          return yield* Effect.forEach(reads, (reading) => Fiber.join(reading));
        }),
      );
      const late = "did not finish answering within 30 seconds.";
      expect(result).toStrictEqual([
        `${at}/silent cannot be read: it ${late}`,
        `${at}/stalled cannot be read: it ${late}`,
        `${at}/to-silent cannot be read: it redirected to ${at}/silent, which ${late}`,
      ]);
      expect(yield* kept(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the 20 seconds a conversion took too long, kills its converter, and another session reads meanwhile",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { at } = yield* site({
          "/nested": html(nested),
          "/page": html("<html><body><p>one</p></body></html>"),
        });
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            const reading = yield* Effect.forkChild(failureOf(textOf(`${at}/nested`)));
            yield* until(converters, (pids) => pids.length > 0);
            const other = yield* shownText(`${at}/page`, { session: S2 });
            yield* TestClock.adjust(Duration.seconds(20));
            const failure = yield* Fiber.join(reading);
            return { other, failure, left: yield* converters };
          }),
        );
        expect(result).toStrictEqual({
          other: "one",
          failure: `${at}/nested cannot be read: its HTML could not be converted to markdown: it took over 20 seconds. Give raw=true to read the HTML.`,
          left: [],
        });
        expect(yield* kept(dir)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("names what stopped a conversion, and raw=true then gives the HTML", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { at } = yield* site({
        "/nested": html(nested),
        "/quotes": html(`<html><body>${"<blockquote>".repeat(20_000)}text</body></html>`),
        "/to-quotes": redirect("/quotes"),
        "/deep.json": typed("application/json", deep),
        "/to-json": redirect("/deep.json"),
      });
      const { result } = yield* withFetch(
        dir,
        Effect.gen(function* () {
          const reading = yield* Effect.forkChild(failureOf(textOf(`${at}/nested`)));
          const pids = yield* until(converters, ({ length }) => length > 0);
          for (const pid of pids) process.kill(pid, "SIGSEGV");
          return {
            killed: yield* Fiber.join(reading),
            others: yield* Effect.forEach(
              ["quotes", "to-quotes", "deep.json", "to-json"],
              (path) => failureOf(textOf(`${at}/${path}`)),
              { concurrency: "unbounded" },
            ),
            files: yield* kept(dir),
            raw: yield* textOf(`${at}/nested`, { raw: true }),
            rawJson: yield* textOf(`${at}/deep.json`, { raw: true }),
          };
        }),
      );
      const crashed = "the converter was killed by SIGSEGV";
      const unconverted = (why: string) =>
        `HTML could not be converted to markdown: ${why}. Give raw=true to read the HTML.`;
      const overflow = unconverted("Maximum call stack size exceeded");
      const over =
        "JSON could not be indented: the result is over 50 MB. Give raw=true to read the JSON as sent.";
      expect(result.killed).toBe(`${at}/nested cannot be read: its ${unconverted(crashed)}`);
      expect(result.others).toStrictEqual([
        `${at}/quotes cannot be read: its ${overflow}`,
        `${at}/to-quotes cannot be read: it redirected to ${at}/quotes, whose ${overflow}`,
        `${at}/deep.json cannot be read: its ${over}`,
        `${at}/to-json cannot be read: it redirected to ${at}/deep.json, whose ${over}`,
      ]);
      expect(result.files).toStrictEqual([]);
      expect(result.raw).toContain("1:<html><body><div>");
      expect(result.rawJson).toContain("1:[[[");
    }).pipe(Effect.scoped),
  );
});
