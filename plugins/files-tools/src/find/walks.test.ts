import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { nativeGlob, replaceGlob } from "@usepico/files-tools/testing";
import { find, tempDir, withFiles, writeText } from "../../test/files-tools.ts";

const entryCap = 200_000;

type Glob = typeof nativeGlob;
type Options = Parameters<Glob>[0];

// pi-natives is the boundary: while a test holds this, its glob answers as the test says.
const globDouble = (
  answer: (options: Options, real: Glob) => ReturnType<Glob>,
): Effect.Effect<ReadonlyArray<Options>, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const calls: Array<Options> = [];
      replaceGlob((options) => {
        calls.push(options);
        return answer(options, nativeGlob);
      });
      return calls;
    }),
    () => Effect.sync(() => replaceGlob(undefined)),
  );

const walkOf = (options: Options) => options.pattern === "**/*";

const settle = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

const settled = Effect.repeat(settle, { times: 20 });

const insides = (answer: { readonly matches: ReadonlyArray<{ readonly inside: string }> }) =>
  answer.matches.map(({ inside }) => inside);

const gated = () => {
  let release: () => void = () => undefined;
  let begin: () => void = () => undefined;
  return {
    gate: new Promise<void>((resolve) => (release = resolve)),
    begun: new Promise<void>((resolve) => (begin = resolve)),
    release: () => release(),
    begin: () => begin(),
  };
};

describe("find's listing", () => {
  it.effect("serves ten callers of one folder with one walk, which goes on while one waits", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/r/a.txt`, "");
      const held = gated();
      let signal: AbortSignal | undefined;
      const calls = yield* globDouble(async (options, real) => {
        if (!walkOf(options)) return real(options);
        signal = options.signal as AbortSignal;
        held.begin();
        await held.gate;
        return real(options);
      });
      yield* Effect.addFinalizer(() => Effect.sync(held.release));
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const fibers = yield* Effect.forEach(Array.from("aaaaaaaaaa"), (letter) =>
            Effect.forkChild(find({ folder: `${dir}/r`, query: letter })),
          );
          yield* Effect.promise(() => held.begun);
          for (const fiber of fibers.slice(0, 9)) yield* Fiber.interrupt(fiber);
          yield* TestClock.adjust(Duration.seconds(3));
          yield* settled;
          const aborted = signal?.aborted;
          held.release();
          return { aborted, last: yield* Effect.forEach(fibers.slice(9), Fiber.join) };
        }),
      );
      expect(calls.filter(walkOf)).toHaveLength(1);
      expect(result.aborted).toBe(false);
      expect(result.last.map(insides)).toStrictEqual([["a.txt"]]);
    }).pipe(Effect.scoped),
  );

  it.effect("stops the walk 2 seconds after the last caller is interrupted, and not before", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/r/a.txt`, "");
      const held = gated();
      let signal: AbortSignal | undefined;
      yield* globDouble(async (options, real) => {
        if (!walkOf(options)) return real(options);
        signal = options.signal as AbortSignal;
        held.begin();
        await held.gate;
        return real(options);
      });
      yield* Effect.addFinalizer(() => Effect.sync(held.release));
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(find({ folder: `${dir}/r`, query: "a" }));
          yield* Effect.promise(() => held.begun);
          yield* Fiber.interrupt(fiber);
          yield* TestClock.adjust(Duration.millis(1900));
          yield* settled;
          const early = signal?.aborted;
          yield* TestClock.adjust(Duration.millis(200));
          yield* settled;
          return { early, late: signal?.aborted };
        }),
      );
      expect(result).toStrictEqual({ early: false, late: true });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers at once from a list older than 3 seconds and walks again behind it, waits for a new walk after 10 seconds, and lets a walk nobody waits for finish",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/r/a.txt`, "");
        const held = gated();
        let walks = 0;
        let signal: AbortSignal | undefined;
        const calls = yield* globDouble(async (options, real) => {
          if (walkOf(options) && ++walks === 2) {
            signal = options.signal as AbortSignal;
            held.begin();
            await held.gate;
          }
          return real(options);
        });
        yield* Effect.addFinalizer(() => Effect.sync(held.release));
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const at = (query: string) =>
              find({ folder: `${dir}/r`, query }).pipe(Effect.map(insides));
            const first = yield* at("");
            yield* writeText(`${dir}/r/b.txt`, "");
            yield* TestClock.adjust(Duration.millis(2900));
            const young = yield* at("");
            const youngWalks = calls.filter(walkOf).length;
            yield* TestClock.adjust(Duration.millis(200));
            const old = yield* at("");
            yield* TestClock.adjust(Duration.millis(2500));
            yield* Effect.promise(() => held.begun);
            yield* settled;
            const stopped = signal?.aborted;
            const during = yield* at("");
            held.release();
            const refreshed = yield* Effect.repeat(Effect.andThen(settle, at("")), {
              until: (names) => names.includes("b.txt"),
              times: 500,
            });
            yield* writeText(`${dir}/r/c.txt`, "");
            yield* TestClock.adjust(Duration.seconds(11));
            const afterPause = yield* at("");
            return { first, young, youngWalks, old, stopped, during, refreshed, afterPause, walks };
          }),
        );
        expect(result).toStrictEqual({
          first: ["a.txt"],
          young: ["a.txt"],
          youngWalks: 1,
          old: ["a.txt"],
          stopped: false,
          during: ["a.txt"],
          refreshed: ["a.txt", "b.txt"],
          afterPause: ["a.txt", "b.txt", "c.txt"],
          walks: 3,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the entries nearest the folder, and says the list is not complete, when a walk times out",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of ["top.txt", "a/one.txt", "a/b/two.txt", "a/b/c/d/e/three.txt"])
          yield* writeText(`${dir}/r/${file}`, "");
        yield* globDouble(async (options, real) => {
          if (walkOf(options) || String(options.pattern).includes("*/*/*/*"))
            throw new Error("Timeout: operation timed out");
          return real(options);
        });
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            deep: find({ folder: `${dir}/r`, query: "two" }),
            near: find({ folder: `${dir}/r`, query: "one" }),
          }),
        );
        expect(insides(result.deep)).toStrictEqual([]);
        expect(insides(result.near)).toStrictEqual(["a/one.txt"]);
        expect(result.near.complete).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the 200000 entries nearest the folder of a folder with more, and says the list is not complete",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/r/a.txt`, "");
        yield* globDouble(async (options, real) =>
          options.maxResults === 1
            ? real(options)
            : {
                matches: Array.from({ length: Number(options.maxResults) }, (_, at) => ({
                  path: at < 100 ? `deep/x/y${at}.txt` : `f${at}.txt`,
                  fileType: 1,
                })),
                totalMatches: 0,
              },
        );
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            last: find({ folder: `${dir}/r`, query: `f${entryCap}.txt` }),
            deep: find({ folder: `${dir}/r`, query: "y98.txt" }),
            dropped: find({ folder: `${dir}/r`, query: "y99.txt" }),
          }),
        );
        expect(insides(result.last)).toStrictEqual([`f${entryCap}.txt`]);
        expect(insides(result.deep)).toStrictEqual(["deep/x/y98.txt"]);
        expect(insides(result.dropped)).toStrictEqual([]);
        expect(result.last.complete).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the lists of 4 folders and walks the oldest again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const name of ["a", "b", "c", "d", "e"]) yield* writeText(`${dir}/${name}/x.txt`, "");
      const calls = yield* globDouble((options, real) => real(options));
      yield* withFiles(
        dir,
        Effect.gen(function* () {
          for (const name of ["a", "b", "c", "d", "e", "e", "d", "a"])
            yield* find({ folder: `${dir}/${name}`, query: "" });
        }),
      );
      expect(calls.filter(walkOf)).toHaveLength(6);
    }).pipe(Effect.scoped),
  );
});
