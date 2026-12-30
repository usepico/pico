import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { FilesToolsApi } from "@usepico/files-tools/api";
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

// pi-natives reads the environment of the process as it started, so the listing runs in a process
// of its own with the XDG directory the test names, never the one of the person running it.
const listedInOwnProcess = async (dir: string, place: string) => {
  const walk = new URL("./listing.ts", import.meta.url).pathname;
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { walk } = await import(${JSON.stringify(walk)});
       const { paths } = await walk(process.argv[1], "/none", new AbortController().signal);
       console.log(JSON.stringify(paths));`,
      `${dir}/${place}`,
    ],
    {
      env: { PATH: Bun.env.PATH ?? "", HOME: `${dir}/nohome`, XDG_CONFIG_HOME: `${dir}/config` },
      stdout: "pipe",
    },
  );
  return JSON.parse(await new Response(child.stdout).text()) as ReadonlyArray<string>;
};

describe("find", () => {
  it("states the limits and ignore rules that the listing keeps, as the tests below pin them", () => {
    const text = FilesToolsApi.actions.find.description;
    expect(text).toContain("holds 200000 entries at most, up to 4 folders are kept");
    expect(text).toContain("answers until 10 seconds after its walk began");
    expect(text).toContain("older than 3 seconds is answered at once");
    expect(text).toContain("outside one it does not");
    expect(text).toContain("does not make `complete` false");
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
            exact: find({ folder: root, query: "main", limit: 2 }),
            short: find({ folder: root, query: "main", limit: 1 }),
            upper: find({ folder: root, query: "MAIN" }),
            capitals: find({ folder: root, query: "readme" }),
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
        expect(insides(result.capitals)).toStrictEqual(["README.md"]);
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
        expect(insides(result.exact)).toStrictEqual(insides(result.main));
        expect(result.exact.more).toBe(false);
        expect(insides(result.short)).toStrictEqual(["src/main.ts"]);
        expect(result.short.more).toBe(true);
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
    "ranks a word by its best match: the name prefix, part, letters at word starts, the folders, the name letters, then the path letters",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of [
          "d1/d2/d3/d4/d5/bar123",
          "d1/d2/d3/d4/1bar12",
          "d1/d2/d3/b-a-r1",
          "d1/xbarx/zzzzzz",
          "d1/bxaxrx",
          "b/a/r/z",
        ])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "bar" }));
        expect(insides(result)).toStrictEqual([
          "d1/d2/d3/d4/d5/bar123",
          "d1/xbarx",
          "d1/d2/d3/d4/1bar12",
          "d1/d2/d3/b-a-r1",
          "d1/xbarx/zzzzzz",
          "d1/bxaxrx",
          "b/a/r",
          "b/a/r/z",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ranks a word with a slash by its best match: the path prefix, part, pieces in later folders, then letters",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of ["a/bcdefgh", "a/bc/d/e", "q/a/bcdef", "a1/zz/bc9", "ax/yb/c"])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "a/bc" }));
        expect(insides(result)).toStrictEqual([
          "a/bc",
          "a/bcdefgh",
          "a/bc/d",
          "a/bc/d/e",
          "q/a/bcdef",
          "a1/zz/bc9",
          "ax/yb/c",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a run of letters as a word start after a space, - _ or ., or at a capital, and ranks it above scattered letters",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of [
          "mxtxs",
          "MAINTAINERS",
          "main.test.ts",
          "m_t_s.ts",
          "m-t-s.ts",
          "fxb",
          "FooBar.ts",
          "foo bar.ts",
        ])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            mts: find({ folder: `${dir}/r`, query: "mts" }),
            fb: find({ folder: `${dir}/r`, query: "fb" }),
          }),
        );
        expect(insides(result.mts)).toStrictEqual([
          "m-t-s.ts",
          "m_t_s.ts",
          "main.test.ts",
          "mxtxs",
          "MAINTAINERS",
        ]);
        expect(insides(result.fb)).toStrictEqual(["FooBar.ts", "foo bar.ts", "fxb"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers only entries that every word matches, and ranges in the original text, also for decomposed and lengthened letters",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of ["main.test.ts", "main.ts", "İcafé.txt", "cafe\u0301.md"])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            both: find({ folder: `${dir}/r`, query: "main test" }),
            missing: find({ folder: `${dir}/r`, query: "main nothing" }),
            lengthened: find({ folder: `${dir}/r`, query: "café" }),
          }),
        );
        expect(insides(result.both)).toStrictEqual(["main.test.ts"]);
        expect(result.both.matches[0]?.ranges).toStrictEqual([
          { from: 0, to: 4 },
          { from: 5, to: 9 },
        ]);
        expect(insides(result.missing)).toStrictEqual([]);
        expect(
          result.lengthened.matches.map(({ inside, ranges }) => [inside, ranges]),
        ).toStrictEqual([
          ["cafe\u0301.md", [{ from: 0, to: 5 }]],
          ["İcafé.txt", [{ from: 1, to: 5 }]],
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
    "does not enter the protected folders of the home folder from the home folder, and searches one opened itself",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const home = `${dir}/home`;
        const real = `${dir}/real-home`;
        for (const file of [
          "Library/Mobile Documents/note.txt",
          "Documents/doc.txt",
          "Downloads/get.txt",
          "work/proj/note.md",
          "work/ignored.txt",
          "note.md",
        ])
          yield* writeText(`${real}/${file}`, "");
        yield* writeText(`${real}/.gitignore`, "ignored.txt\n");
        yield* Effect.promise(async () => {
          const { symlink } = await import("node:fs/promises");
          await symlink(real, home);
          await symlink(real, `${dir}/home-link`);
        });
        const { result } = yield* withFiles(
          dir,
          Effect.all({
            home: find({ folder: home, query: "" }),
            above: find({ folder: dir, query: "note" }),
            docs: find({ folder: `${home}/Documents`, query: "" }),
            tilde: find({ folder: "~", query: "note" }),
            linked: find({ folder: `${dir}/home-link`, query: "" }),
            real: find({ folder: real, query: "" }),
            ignored: find({ folder: home, query: "ignored" }),
          }),
        );
        expect(insides(result.home)).toStrictEqual([
          "Documents",
          "Downloads",
          "Library",
          "work",
          ".gitignore",
          "note.md",
          "work/proj",
          "work/proj/note.md",
        ]);
        expect(result.home.complete).toBe(false);
        expect(insides(result.above)).toStrictEqual([
          "real-home/note.md",
          "real-home/work/proj/note.md",
        ]);
        expect(insides(result.docs)).toStrictEqual(["doc.txt"]);
        expect(result.docs.complete).toBe(true);
        expect(insides(result.tilde)).toStrictEqual(["note.md", "work/proj/note.md"]);
        expect(insides(result.linked)).toStrictEqual(insides(result.home));
        expect(insides(result.real)).toStrictEqual(insides(result.home));
        expect(result.linked.complete).toBe(false);
        expect(insides(result.ignored)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves out what the global git ignore file names inside a git repository, and not outside one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/config/git/ignore`, "*.globalignored\n");
        for (const place of ["repo", "plain"])
          for (const file of ["a.globalignored", "b.txt"])
            yield* writeText(`${dir}/${place}/${file}`, "");
        const listed = (place: string) => Effect.promise(() => listedInOwnProcess(dir, place));
        yield* Effect.sync(() => Bun.spawnSync(["git", "init", "-q", `${dir}/repo`]));
        expect(yield* listed("repo")).toStrictEqual(["b.txt"]);
        expect(yield* listed("plain")).toStrictEqual(["a.globalignored", "b.txt"]);
      }).pipe(Effect.scoped),
  );

  it.effect("puts a typed path before the entries inside it, though their names are shorter", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const file of ["src/util/x.c", "src/util/y.ts"])
        yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "src/util" }));
      expect(insides(result)).toStrictEqual(["src/util", "src/util/x.c", "src/util/y.ts"]);
    }).pipe(Effect.scoped),
  );

  it.effect("finds a name in capitals with a query in capitals, as one in lower case", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const file of ["a/ΟΣ.txt", "b/οσ.txt"]) yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          capitals: find({ folder: `${dir}/r`, query: "ΟΣ" }),
          small: find({ folder: `${dir}/r`, query: "οσ" }),
        }),
      );
      expect(insides(result.capitals).toSorted()).toStrictEqual(["a/ΟΣ.txt", "b/οσ.txt"]);
      expect(insides(result.small).toSorted()).toStrictEqual(["a/ΟΣ.txt", "b/οσ.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("finds a name with a final sigma by a query with either sigma", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const file of ["a/ος.txt", "b/ΟΣ.md"]) yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          capitals: find({ folder: `${dir}/r`, query: "ΟΣ" }),
          small: find({ folder: `${dir}/r`, query: "οσ" }),
          final: find({ folder: `${dir}/r`, query: "ος" }),
        }),
      );
      for (const each of [result.capitals, result.small, result.final])
        expect(insides(each).toSorted()).toStrictEqual(["a/ος.txt", "b/ΟΣ.md"]);
    }).pipe(Effect.scoped),
  );

  it.effect("finds decomposed Hangul by the composed query, with ranges in the original", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const two = "\u1100\u1161";
      const three = "\u1100\u1161\u11A8";
      const final = "\uAC00\u11A8";
      for (const file of [`x${two}y.txt`, `${three}z.txt`, `${final}w.txt`])
        yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(
        dir,
        Effect.all({
          two: find({ folder: `${dir}/r`, query: "가y" }),
          three: find({ folder: `${dir}/r`, query: "각z" }),
          final: find({ folder: `${dir}/r`, query: "각w" }),
        }),
      );
      const shown = (each: typeof result.two) =>
        each.matches.map(({ inside, ranges }) => [inside, ranges]);
      expect(shown(result.two)).toStrictEqual([[`x${two}y.txt`, [{ from: 1, to: 4 }]]]);
      expect(shown(result.three)).toStrictEqual([[`${three}z.txt`, [{ from: 0, to: 4 }]]]);
      expect(shown(result.final)).toStrictEqual([[`${final}w.txt`, [{ from: 0, to: 3 }]]]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers a typed folder with its direct children before deeper entries", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const file of ["kernel/bpf/x.c", "kernel/trace/rv/y.c"])
        yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "kernel/" }));
      expect(insides(result)).toStrictEqual([
        "kernel/bpf",
        "kernel/trace",
        "kernel/trace/rv",
        "kernel/bpf/x.c",
        "kernel/trace/rv/y.c",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ranks several words by the total of their places, so a folder beats what lies in it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of ["kernel/sched/ext/x", "kernel/sched/rt.c"])
          yield* writeText(`${dir}/r/${file}`, "");
        const { result } = yield* withFiles(
          dir,
          find({ folder: `${dir}/r`, query: "kernel sched" }),
        );
        expect(insides(result)).toStrictEqual([
          "kernel/sched",
          "kernel/sched/ext/x",
          "kernel/sched/ext",
          "kernel/sched/rt.c",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves out a folder with a junk name and what lies in it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      for (const file of [".DS_Store/leaked.txt", "a/Thumbs.db/leaked.txt", "a/kept.txt"])
        yield* writeText(`${dir}/r/${file}`, "");
      const { result } = yield* withFiles(dir, find({ folder: `${dir}/r`, query: "" }));
      expect(insides(result)).toStrictEqual(["a", "a/kept.txt"]);
    }).pipe(Effect.scoped),
  );
});
