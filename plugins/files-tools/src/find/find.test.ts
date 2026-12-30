import { describe, expect, it } from "@effect/vitest";
import { FilesToolsApi } from "@usepico/files-tools/api";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import {
  failureOf,
  find,
  tempDir,
  withFiles,
  withMode,
  writeText,
} from "../../test/files-tools.ts";

const insides = (answer: { readonly matches: ReadonlyArray<{ readonly inside: string }> }) =>
  answer.matches.map(({ inside }) => inside);

const repo = (dir: string) =>
  Effect.gen(function* () {
    for (const file of [
      ".github/ci.yml",
      "src/main.ts",
      "src/util/main.test.ts",
      "src/util/index.ts",
      "docs/notes/file #1.md",
      "docs/猫/文件.md",
      "docs/cafe\u0301.txt",
      "build/out.js",
      "node_modules/x/main.js",
      "pkg/dist/gen.js",
      "pkg/keep.log",
      ".DS_Store",
      "README.md",
    ])
      yield* writeText(`${dir}/r/${file}`, "");
    yield* writeText(`${dir}/r/.gitignore`, "build\n");
    yield* writeText(`${dir}/r/pkg/.gitignore`, "dist/\n");
  });

describe("find", () => {
  it("tells a caller the limits, the order and what is left out", () => {
    const text = FilesToolsApi.actions.find.description;
    expect(text).toContain("holds 200000 entries");
    expect(text).toContain("for 5 seconds");
    expect(text).toContain("3 seconds");
    expect(text).toContain("global git ignore file is not read");
  });

  it.effect(
    "ranks by name before folders, leaves out what is ignored, and matches decoded text and # literally",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* repo(dir);
        const root = `${dir}/r`;
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            main: find({ folder: root, query: "main" }),
            upper: find({ folder: root, query: "MAIN" }),
            words: find({ folder: root, query: "file 1" }),
            hash: find({ folder: root, query: "#1" }),
            nothing: find({ folder: root, query: "#2" }),
            cjk: find({ folder: root, query: "猫 文件" }),
            decomposed: find({ folder: root, query: "café" }),
            along: find({ folder: root, query: "util/ma" }),
            github: find({ folder: root, query: "ci.yml" }),
            ignored: find({ folder: root, query: "gen" }),
            junk: find({ folder: root, query: "ds_store" }),
            empty: find({ folder: root, query: "" }),
            limited: find({ folder: root, query: "", limit: 2 }),
          }),
        );
        expect(insides(result.main)).toStrictEqual(["src/main.ts", "src/util/main.test.ts"]);
        expect(result.main.matches[0]).toStrictEqual({
          path: `${root}/src/main.ts`,
          inside: "src/main.ts",
          folder: false,
          ranges: [{ from: 4, to: 8 }],
        });
        expect(insides(result.upper)).toStrictEqual(insides(result.main));
        expect(insides(result.words)).toStrictEqual(["docs/notes/file #1.md"]);
        expect(insides(result.hash)).toStrictEqual(["docs/notes/file #1.md"]);
        expect(insides(result.nothing)).toStrictEqual([]);
        expect(insides(result.cjk)).toStrictEqual(["docs/猫/文件.md"]);
        expect(insides(result.decomposed)).toStrictEqual(["docs/cafe\u0301.txt"]);
        expect(insides(result.along)).toStrictEqual(["src/util/main.test.ts"]);
        expect(insides(result.github)).toStrictEqual([".github/ci.yml"]);
        expect(insides(result.ignored)).toStrictEqual([]);
        expect(insides(result.junk)).toStrictEqual([]);
        expect(insides(result.empty).slice(0, 6)).toStrictEqual([
          ".github",
          "docs",
          "pkg",
          "src",
          ".gitignore",
          "README.md",
        ]);
        expect(result.empty.matches.map(({ folder }) => folder).slice(0, 4)).toStrictEqual([
          true,
          true,
          true,
          true,
        ]);
        expect(insides(result.limited)).toStrictEqual([".github", "docs"]);
        expect(result.limited.more).toBe(true);
        expect(result.main.more).toBe(false);
        expect(result.main.complete).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("answers 50 matches by default and at most 200, and rejects a larger limit", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (let at = 0; at < 230; at++) yield* writeText(`${dir}/r/f${at}.txt`, "");
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          standard: find({ folder: `${dir}/r`, query: "f" }),
          most: find({ folder: `${dir}/r`, query: "f", limit: 200 }),
          over: failureOf(find({ folder: `${dir}/r`, query: "f", limit: 201 })),
        }),
      );
      expect(result.standard.matches).toHaveLength(50);
      expect(result.standard.more).toBe(true);
      expect(result.most.matches).toHaveLength(200);
      expect(result.over).toContain("limit");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ranks a name equal to the word, then a prefix, a part, letters in order, and folders",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of [
          "a/xtoolx.ts",
          "a/tool.ts",
          "b/tool",
          "a/toolbox.ts",
          "a/t-o-o-l.ts",
          "tool/b.ts",
        ])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "tool" }));
        expect(insides(result)).toStrictEqual([
          "tool",
          "b/tool",
          "a/tool.ts",
          "a/toolbox.ts",
          "a/xtoolx.ts",
          "a/t-o-o-l.ts",
          "tool/b.ts",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("lists a link as a row, a folder when it points to a folder, and never enters it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/r/real/inner.txt`, "");
      yield* writeText(`${dir}/outside/secret.txt`, "");
      yield* Effect.promise(async () => {
        const { symlink } = await import("node:fs/promises");
        await symlink("..", `${dir}/r/real/loop`);
        await symlink(`${dir}/outside`, `${dir}/r/out`);
        await symlink(`${dir}/r/real/inner.txt`, `${dir}/r/alias.txt`);
        await symlink(`${dir}/r/missing`, `${dir}/r/broken`);
      });
      const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "" }));
      expect(result.matches.map(({ inside, folder }) => [inside, folder])).toStrictEqual([
        ["out", true],
        ["real", true],
        ["alias.txt", false],
        ["real/loop", true],
        ["real/inner.txt", false],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails for a relative, missing or unreadable folder or a file, each in its own words, and skips an unreadable inner folder",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/r/f.txt`, "");
        yield* writeText(`${dir}/r/locked/z.txt`, "");
        yield* writeText(`${dir}/r/open/y.txt`, "");
        yield* writeText(`${dir}/closed/x.txt`, "");
        yield* withMode(`${dir}/r/locked`, 0);
        yield* withMode(`${dir}/closed`, 0);
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            relative: failureOf(find({ folder: "r", query: "" })),
            missing: failureOf(find({ folder: `${dir}/none`, query: "" })),
            file: failureOf(find({ folder: `${dir}/r/f.txt`, query: "" })),
            closed: failureOf(find({ folder: `${dir}/closed`, query: "" })),
            inner: find({ folder: `${dir}/r`, query: "" }),
          }),
        );
        expect(result.relative).toContain("not an absolute path");
        expect(result.missing).toContain("does not exist");
        expect(result.file).toContain("is not a folder");
        expect(result.closed).toContain("cannot be read");
        expect(insides(result.inner)).toStrictEqual(["locked", "open", "f.txt", "open/y.txt"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sees a new file after the list is 5 seconds old, and a folder that appears after a failure",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/r/a.txt`, "");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const first = yield* find({ folder: `${dir}/r`, query: "" });
            yield* writeText(`${dir}/r/b.txt`, "");
            const cached = yield* find({ folder: `${dir}/r`, query: "" });
            yield* TestClock.adjust(Duration.millis(5200));
            const later = yield* find({ folder: `${dir}/r`, query: "" });
            const gone = yield* failureOf(find({ folder: `${dir}/later`, query: "" }));
            yield* writeText(`${dir}/later/c.txt`, "");
            const there = yield* find({ folder: `${dir}/later`, query: "" });
            return { first, cached, later, gone, there };
          }),
        );
        expect(insides(result.first)).toStrictEqual(["a.txt"]);
        expect(insides(result.cached)).toStrictEqual(["a.txt"]);
        expect(insides(result.later)).toStrictEqual(["a.txt", "b.txt"]);
        expect(result.gone).toContain("does not exist");
        expect(insides(result.there)).toStrictEqual(["c.txt"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not enter the protected folders of the home folder from the home folder, and searches one opened itself",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const home = `${dir}/home`;
        for (const file of [
          "Library/Mobile Documents/note.txt",
          "Documents/doc.txt",
          "Downloads/get.txt",
          "work/proj/note.md",
          "note.md",
        ])
          yield* writeText(`${home}/${file}`, "");
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            home: find({ folder: home, query: "" }),
            above: find({ folder: dir, query: "note" }),
            docs: find({ folder: `${home}/Documents`, query: "" }),
            tilde: find({ folder: "~", query: "note" }),
          }),
        );
        expect(insides(result.home)).toStrictEqual([
          "Documents",
          "Downloads",
          "Library",
          "work",
          "note.md",
          "work/proj",
          "work/proj/note.md",
        ]);
        expect(result.home.complete).toBe(false);
        expect(insides(result.above)).toStrictEqual(["home/note.md", "home/work/proj/note.md"]);
        expect(insides(result.docs)).toStrictEqual(["doc.txt"]);
        expect(result.docs.complete).toBe(true);
        expect(insides(result.tilde)).toStrictEqual(["note.md", "work/proj/note.md"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the walk of a listing nobody waits for after the interrupted caller, and serves ten callers of one folder with one walk",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/r/a.txt`, "");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const fibers = yield* Effect.forEach(Array.from("aaaaaaaaaa"), (letter) =>
              Effect.forkChild(find({ folder: `${dir}/r`, query: letter })),
            );
            yield* Effect.forEach(fibers.slice(0, 1), Fiber.interrupt);
            const rest = yield* Effect.forEach(fibers.slice(1), Fiber.join);
            return rest.map(insides);
          }),
        );
        expect(result).toStrictEqual(Array.from({ length: 9 }, () => ["a.txt"]));
      }).pipe(Effect.scoped),
  );
});
