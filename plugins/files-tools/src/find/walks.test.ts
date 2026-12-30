import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { nativeGlob, replaceGlob } from "@usepico/files-tools/testing";
import { failureOf, find, tempDir, withFiles, writeText } from "../../test/files-tools.ts";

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
          yield* Effect.repeat(settle, { until: () => signal?.aborted === true });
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
            deep: find({ folder: `${dir}/r`, query: "three" }),
            near: find({ folder: `${dir}/r`, query: "two" }),
          }),
        );
        expect(insides(result.deep)).toStrictEqual([]);
        expect(insides(result.near)).toStrictEqual(["a/b/two.txt"]);
        expect(result.near.complete).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the first 200000 entries of a folder with more, and says the list is not complete",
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
            last: find({ folder: `${dir}/r`, query: `f${entryCap - 1}.txt` }),
            deep: find({ folder: `${dir}/r`, query: "y98.txt" }),
            dropped: find({ folder: `${dir}/r`, query: `f${entryCap}.txt` }),
          }),
        );
        expect(insides(result.last)).toStrictEqual([`f${entryCap - 1}.txt`]);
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

  it.effect("keeps four folders when one that is not the oldest is listed again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const name of ["a", "b", "c", "d"]) yield* writeText(`${dir}/${name}/x.txt`, "");
      yield* globDouble((options, real) => real(options));
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const at = (name: string) =>
            find({ folder: `${dir}/${name}`, query: "" }).pipe(Effect.map(insides));
          yield* Effect.forEach(["a", "b", "c", "d"], at);
          yield* TestClock.adjust(Duration.millis(3500));
          yield* writeText(`${dir}/b/new.txt`, "");
          yield* at("b");
          yield* Effect.repeat(Effect.andThen(settle, at("b")), {
            until: (names) => names.includes("new.txt"),
          });
          yield* writeText(`${dir}/a/new.txt`, "");
          return yield* at("a");
        }),
      );
      expect(result).toStrictEqual(["x.txt"]);
    }).pipe(Effect.scoped),
  );

  const protectedNames = ["Library", "Documents", "Desktop"];

  const homeWith = (dir: string, names: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      for (const name of protectedNames) yield* writeText(`${dir}/home/${name}/deep/f.txt`, "");
      for (const name of names) yield* writeText(`${dir}/home/${name}/deep/f.txt`, "");
    });

  const timesOut = (options: Options, real: Glob) => {
    if (options.recursive) throw new Error("Timeout: operation timed out");
    return real(options);
  };

  it.effect("lists a home of 300 folders level by level without a glob native refuses", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const names = Array.from({ length: 300 }, (_, at) => `u${at}`);
      yield* homeWith(dir, names);
      yield* globDouble(async (options, real) => timesOut(options, real));
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          last: find({ folder: `${dir}/home`, query: "u299/deep/f.txt" }),
          first: find({ folder: `${dir}/home`, query: "u0/deep/f.txt" }),
        }),
      );
      expect(insides(result.last)).toContain("u299/deep/f.txt");
      expect(insides(result.first)).toContain("u0/deep/f.txt");
      expect(result.first.complete).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "enters folders whose names hold glob characters, once, in a whole walk and level by level, and asks native to open no folder that is not entered",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const names = [
          "Work, misc",
          "[archive]",
          "back-slash",
          "a{b}",
          "star*x",
          "!bang",
          "q?m",
          "plain",
          "Document{",
          "Document}",
          "Librar[",
        ];
        const unreachable = ["back\\slash", "Librar\\y"];
        yield* homeWith(dir, [...names, ...unreachable]);
        // The patterns are run on a folder that holds only the folders that are not entered, so what
        // they would open there is what native is asked to open.
        const probe = `${dir}/probe`;
        for (const name of protectedNames) yield* writeText(`${probe}/${name}/deep/f.txt`, "");
        const opened: Array<string> = [];
        let levels = false;
        yield* globDouble(async (options, real) => {
          const { matches } = await real({ ...options, path: probe });
          opened.push(...matches.map(({ path }) => path).filter((path) => path.includes("/")));
          return levels ? timesOut(options, real) : real(options);
        });
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const at = Effect.all({
              files: find({ folder: `${dir}/home`, query: "f.txt" }),
              barred: find({ folder: `${dir}/home`, query: "Library" }),
              held: find({ folder: `${dir}/home`, query: "back" }),
            });
            const whole = yield* at;
            levels = true;
            yield* TestClock.adjust(Duration.seconds(11));
            return { whole, levels: yield* at };
          }),
        );
        const expected = names.map((name) => `${name}/deep/f.txt`).toSorted();
        for (const each of [result.whole, result.levels]) {
          expect(insides(each.files).toSorted()).toStrictEqual(expected);
          expect(insides(each.barred)).toStrictEqual(["Library", "Librar\\y"]);
          expect(insides(each.held)).toContain("back\\slash");
          expect(each.files.complete).toBe(false);
        }
        expect(opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not enter a folder with a brace in its name that holds the home folder, nor a folder beside it that a glob for the same name would open",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of [
          "we{ird/home/Library/x.txt",
          "we{ird/home/a.txt",
          "we}ird/f.txt",
          "plain/f.txt",
        ])
          yield* writeText(`${dir}/${file}`, "");
        yield* Effect.promise(async () => {
          const { symlink } = await import("node:fs/promises");
          await symlink(`${dir}/we{ird/home`, `${dir}/home`);
        });
        const probe = yield* tempDir;
        yield* writeText(`${probe}/we{ird/home/Library/x.txt`, "");
        const opened: Array<string> = [];
        yield* globDouble(async (options, real) => {
          const { matches } = await real({ ...options, path: probe });
          opened.push(
            ...matches.map(({ path }) => path).filter((path) => path.includes("Library")),
          );
          return real(options);
        });
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            files: find({ folder: dir, query: "f.txt" }),
            rows: find({ folder: dir, query: "ird" }),
          }),
        );
        expect(insides(result.files)).toStrictEqual(["plain/f.txt"]);
        expect(insides(result.rows).filter((each) => each.startsWith("we"))).toStrictEqual([
          "we{ird",
          "we}ird",
        ]);
        expect(opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("fails with a short message that holds no glob pattern when native fails", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* homeWith(dir, ["a"]);
      yield* globDouble(async (options, real) => {
        if (options.maxResults === 1) return real(options);
        throw new Error(`Invalid glob pattern: {${"u/*,".repeat(500)}}`);
      });
      const warnings: Array<string> = [];
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const missing = yield* failureOf(find({ folder: `${dir}/nothing`, query: "" }));
          const message = yield* failureOf(find({ folder: `${dir}/home`, query: "" }));
          return { missing, message };
        }),
      ).pipe(
        Effect.provide(
          Logger.layer([
            Logger.make<unknown, void>(({ logLevel, message }) => {
              if (logLevel === "Warn") warnings.push(String(message));
            }),
          ]),
        ),
      );
      expect(result.message).toContain("cannot list");
      expect(result.message.length).toBeLessThan(200);
      expect(result.message).not.toContain("{");
      expect(result.missing).toContain("does not exist");
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("Invalid glob pattern");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lists a folder once when a name with a brace also matches the glob of another unit",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const fillers = Array.from({ length: 150 }, (_, at) => `a|t${String(at).padStart(3, "0")}`);
        yield* homeWith(dir, ["a{b", ...fillers, "a}b"]);
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            open: find({ folder: `${dir}/home`, query: "a{b/deep/f.txt" }),
            close: find({ folder: `${dir}/home`, query: "a}b/deep/f.txt" }),
          }),
        );
        expect(insides(result.open)).toStrictEqual(["a{b/deep/f.txt"]);
        expect(insides(result.close)).toStrictEqual(["a}b/deep/f.txt"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the rows of the root that were listed when a listing of a folder inside times out",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/other.txt`, "");
        yield* writeText(`${dir}/home/a.txt`, "");
        yield* writeText(`${dir}/home/Library/x.txt`, "");
        yield* globDouble(async (options, real) => {
          if (options.pattern === "home/*") throw new Error("Timeout: operation timed out");
          return real(options);
        });
        const { result } = yield* withFiles(dir, find({ folder: dir, query: "" }));
        expect(insides(result)).toContain("other.txt");
        expect(insides(result)).toContain("home");
        expect(result.complete).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "holds at most 200000 rows in all, however many each listing of a split root returns",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/home/a.txt`, "");
        yield* writeText(`${dir}/home/Library/x.txt`, "");
        yield* globDouble(async (options, real) => {
          const pattern = String(options.pattern);
          if (pattern !== "*" && pattern !== "home/*") return real(options);
          const prefix = pattern === "*" ? "" : "home/";
          return {
            matches: Array.from({ length: Number(options.maxResults) }, (_, at) =>
              prefix === "" && at === 0
                ? { path: "home", fileType: 2 }
                : { path: `${prefix}r${at}.txt`, fileType: 1 },
            ),
            totalMatches: 0,
          };
        });
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            last: find({ folder: dir, query: `r${entryCap - 1}.txt` }),
            over: find({ folder: dir, query: `r${entryCap}.txt` }),
            inside: find({ folder: dir, query: "home/r1.txt" }),
          }),
        );
        expect(insides(result.last)).toStrictEqual([`r${entryCap - 1}.txt`]);
        expect(insides(result.over)).toStrictEqual([]);
        expect(insides(result.inside)).toStrictEqual([]);
        expect(result.last.complete).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("cuts a split root to 200000 rows when a later listing of it times out", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/home/Library/x.txt`, "");
      yield* globDouble(async (options, real) => {
        const pattern = String(options.pattern);
        if (pattern === "home/*") throw new Error("Timeout: operation timed out");
        if (pattern !== "*") return real(options);
        return {
          matches: Array.from({ length: Number(options.maxResults) }, (_, at) =>
            at === 0 ? { path: "home", fileType: 2 } : { path: `r${at}.txt`, fileType: 1 },
          ),
          totalMatches: 0,
        };
      });
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          last: find({ folder: dir, query: `r${entryCap - 1}.txt` }),
          over: find({ folder: dir, query: `r${entryCap}.txt` }),
        }),
      );
      expect(insides(result.last)).toStrictEqual([`r${entryCap - 1}.txt`]);
      expect(insides(result.over)).toStrictEqual([]);
      expect(result.last.complete).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("counts the 3 seconds from before the check that the folder can be read", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/r/a.txt`, "");
      const calls = yield* globDouble(async (options, real) => {
        if (options.maxResults === 1) {
          const until = performance.now() + 1600;
          while (performance.now() < until);
        }
        return real(options);
      });
      yield* withFiles(dir, find({ folder: `${dir}/r`, query: "a" }));
      const timeouts = calls.map(({ timeoutMs }) => Number(timeoutMs));
      expect(timeouts[0]).toBeLessThanOrEqual(3000);
      expect(Math.max(...timeouts.slice(1))).toBeLessThanOrEqual(1450);
    }).pipe(Effect.scoped),
  );
});
