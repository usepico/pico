import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { FilesApi } from "@pico/plugin-files/api";
import {
  exists,
  failureOf,
  modeOf,
  readText,
  setMode,
  tempDir,
  withFiles,
  withMode,
  writeText,
} from "../test/files.ts";

const read = (input: typeof FilesApi.actions.read.input.Type) =>
  Actions.call(FilesApi.actions.read, input);

const edit = (input: typeof FilesApi.actions.edit.input.Type) =>
  Actions.call(FilesApi.actions.edit, input);

describe("edit", () => {
  it.effect("changes exactly the lines a patch targets and answers the diff and the new tag", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/f.txt`, "a\nb\nc\nd\n");
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const { tag } = yield* read({ path: "f.txt", cwd, session: "s1" });
          return yield* edit({ input: `[f.txt#${tag}]\nPUT 2.=3:\n+B\n+C\n`, cwd, session: "s1" });
        }),
      );
      const tag = hashlineFileHash("a\nB\nC\nd\n");
      expect(yield* readText(`${cwd}/f.txt`)).toBe("a\nB\nC\nd\n");
      expect(result.path).toBe(`${cwd}/f.txt`);
      expect(result.tag).toBe(tag);
      expect(result.diff.split("\n").filter((line) => /^[-+]/u.test(line))).toStrictEqual([
        "-2|b",
        "-3|c",
        "+2|B",
        "+3|C",
      ]);
      expect(result.text).toBe(`[f.txt#${tag}]\n1:a\n2:B\n3:C\n4:d`);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses every patch whose tag is not the file's tag on disk, wherever the file changed, with or without a session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const names = ["near", "far", "rem", "bare"];
        for (const name of names) yield* writeText(`${cwd}/${name}.txt`, "a\nb\nc\n");
        const tag = hashlineFileHash("a\nb\nc\n");
        const after = {
          near: "a\nB on disk\nc\n",
          far: "a\nb\nC on disk\n",
          rem: "a\nb\nC on disk\n",
          bare: "a\nb\nC on disk\n",
        };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            for (const name of ["near", "far", "rem"])
              yield* read({ path: `${name}.txt`, cwd, session: "s1" });
            for (const name of names) yield* writeText(`${cwd}/${name}.txt`, Object(after)[name]);
            return yield* Effect.all([
              failureOf(edit({ input: `[near.txt#${tag}]\nPUT 2.=2:\n+b2\n`, cwd, session: "s1" })),
              failureOf(edit({ input: `[far.txt#${tag}]\nPUT 1.=1:\n+A\n`, cwd, session: "s1" })),
              failureOf(edit({ input: `[rem.txt#${tag}]\nREM\n`, cwd, session: "s1" })),
              failureOf(edit({ input: `[bare.txt#${tag}]\nPUT 1.=1:\n+A\n`, cwd })),
            ]);
          }),
        );
        expect(result).toStrictEqual(
          names.map(
            (name) =>
              `${name}.txt has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
          ),
        );
        for (const name of names)
          expect(yield* readText(`${cwd}/${name}.txt`)).toBe(Object(after)[name]);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a stale tag when the header quotes the path", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const names = ["double", "single"];
      for (const name of names) yield* writeText(`${cwd}/${name}.txt`, "a\nb\nc\n");
      const tag = hashlineFileHash("a\nb\nc\n");
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          for (const name of names) yield* read({ path: `${name}.txt`, cwd, session: "s1" });
          for (const name of names) yield* writeText(`${cwd}/${name}.txt`, "a\nb\nC on disk\n");
          return yield* Effect.forEach(['"double.txt"', "'single.txt'"], (path) =>
            failureOf(edit({ input: `[${path}#${tag}]\nPUT 1.=1:\n+A\n`, cwd, session: "s1" })),
          );
        }),
      );
      expect(result).toStrictEqual(
        names.map(
          (name) =>
            `${name}.txt has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
        ),
      );
      for (const name of names)
        expect(yield* readText(`${cwd}/${name}.txt`)).toBe("a\nb\nC on disk\n");
    }).pipe(Effect.scoped),
  );

  it.effect("writes nothing when the edit engine reads the header as another file", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const files = ["stars.txt", "label.txt", "f.txt", '"f.txt"'];
      for (const name of files) yield* writeText(`${cwd}/${name}`, "a\nb\n");
      const tag = hashlineFileHash("a\nb\n");
      const { result } = yield* withFiles(
        dir,
        Effect.forEach(
          ["*** stars.txt", "Update File: label.txt", '*** Update File: "f.txt"'],
          (path) => failureOf(edit({ input: `[${path}#${tag}]\nPUT 1.=1:\n+A\n`, cwd })),
        ),
      );
      const other = (ours: string, theirs: string) =>
        `pico/files checked ${ours}, but the edit engine read the header as ${theirs}, so nothing was written. Write the header as \`read\` shows it.`;
      expect(result).toStrictEqual([
        other("*** stars.txt", "stars.txt"),
        other("Update File: label.txt", "label.txt"),
        other('*** Update File: "f.txt"', '"f.txt"'),
      ]);
      for (const name of files) expect(yield* readText(`${cwd}/${name}`)).toBe("a\nb\n");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a patch for a file whose content changed after the session read it, also when its tag did not",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const tag = hashlineFileHash("line 442\n");
        expect(hashlineFileHash("line 588\n")).toBe(tag);
        yield* writeText(`${cwd}/f.txt`, "line 442\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* read({ path: "f.txt", cwd, session: "s1" });
            yield* writeText(`${cwd}/f.txt`, "line 588\n");
            return yield* Effect.all([
              failureOf(edit({ input: `[f.txt#${tag}]\nPUT >1:\n+added\n`, cwd, session: "s1" })),
              failureOf(edit({ input: `[f.txt#${tag}]\nREM\n`, cwd, session: "s1" })),
            ]);
          }),
        );
        const changed = `f.txt has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`;
        expect(result).toStrictEqual([changed, changed]);
        expect(yield* readText(`${cwd}/f.txt`)).toBe("line 588\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a patch after a session's read that failed, when the file changed and kept its tag since the read that succeeded",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const tag = hashlineFileHash("line 442\n");
        yield* writeText(`${cwd}/f.txt`, "line 442\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* read({ path: "f.txt", cwd, session: "s1" });
            yield* writeText(`${cwd}/f.txt`, "line 588\n");
            const past = yield* failureOf(read({ path: "f.txt", offset: 2, cwd, session: "s1" }));
            const rem = yield* failureOf(
              edit({ input: `[f.txt#${tag}]\nREM\n`, cwd, session: "s1" }),
            );
            return { past, rem };
          }),
        );
        expect(result).toStrictEqual({
          past: "offset 2 is past the end of f.txt (1 lines)",
          rem: `f.txt has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
        });
        expect(yield* readText(`${cwd}/f.txt`)).toBe("line 588\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a patch for two files, also when one of its sections is a REM, and changes neither file",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/f.txt`, "a\n");
        yield* writeText(`${cwd}/g.txt`, "x\n");
        const f = hashlineFileHash("a\n");
        const g = hashlineFileHash("x\n");
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            failureOf(
              edit({ input: `[f.txt#${f}]\nPUT 1.=1:\n+A\n[g.txt#${g}]\nPUT 1.=1:\n+X\n`, cwd }),
            ),
            failureOf(edit({ input: `[f.txt#${f}]\nREM\n[g.txt#${g}]\nPUT 1.=1:\n+X\n`, cwd })),
          ]),
        );
        expect(result).toStrictEqual([
          "This patch has 2 sections, for f.txt, g.txt; send one `[PATH#TAG]` section per edit.",
          "This patch has 2 sections, for f.txt, g.txt; send one `[PATH#TAG]` section per edit.",
        ]);
        expect(yield* readText(`${cwd}/f.txt`)).toBe("a\n");
        expect(yield* readText(`${cwd}/g.txt`)).toBe("x\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a patch with two sections for the same file and leaves the file as it was",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/a`, "a\nb\n");
        const tag = hashlineFileHash("a\nb\n");
        const { result } = yield* withFiles(
          dir,
          failureOf(
            edit({
              input: `*** Begin Patch\n[a#${tag}]\nPUT 1.=1:\n+X\n[a#${tag}]\nPUT 2.=2:\n+Y\n*** End Patch\n`,
              cwd,
            }),
          ),
        );
        expect(result).toBe(
          "This patch has 2 sections, for a, a; send one `[PATH#TAG]` section per edit.",
        );
        expect(yield* readText(`${cwd}/a`)).toBe("a\nb\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deletes the file a REM names and answers its path, the removed lines as a diff, and no tag",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const long = Array.from({ length: 4000 }, (_, at) => `row ${at + 1}\n`).join("");
        yield* writeText(`${cwd}/f.txt`, "a\nb\n");
        yield* writeText(`${cwd}/long.txt`, long);
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            edit({ input: `[f.txt#${hashlineFileHash("a\nb\n")}]\nREM\n`, cwd }),
            edit({ input: `[long.txt#${hashlineFileHash(long)}]\nREM\n`, cwd }),
          ]),
        );
        expect(yield* exists(`${cwd}/f.txt`)).toBe(false);
        expect(yield* exists(`${cwd}/long.txt`)).toBe(false);
        expect(result[0]).toStrictEqual({
          path: `${cwd}/f.txt`,
          diff: "-1|a\n-2|b",
          text: "Deleted f.txt.",
        });
        const rows = result[1].diff.split("\n");
        expect(rows.at(-1)).toMatch(/^\[diff cut: 30000 of \d+ characters shown\]$/u);
        expect(rows.slice(0, 100)).toStrictEqual(
          Array.from({ length: 100 }, (_, at) => `-${at + 1}|row ${at + 1}`),
        );
        expect(rows.slice(0, -1).join("\n").length).toBe(30_000);
      }).pipe(Effect.scoped),
  );

  it.effect("moves a file with MV and answers its new path and tag", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/f.txt`, "a\nb\n");
      const { result } = yield* withFiles(
        dir,
        edit({ input: `[f.txt#${hashlineFileHash("a\nb\n")}]\nPUT 1.=1:\n+A\nMV d/e.txt\n`, cwd }),
      );
      expect(yield* exists(`${cwd}/f.txt`)).toBe(false);
      expect(yield* readText(`${cwd}/d/e.txt`)).toBe("A\nb\n");
      expect({ path: result.path, tag: result.tag }).toStrictEqual({
        path: `${cwd}/d/e.txt`,
        tag: hashlineFileHash("A\nb\n"),
      });
    }).pipe(Effect.scoped),
  );

  it.effect("gives a moved file its source's permissions, onto a new file or an existing one", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/run.sh`, "echo\n");
      yield* writeText(`${cwd}/key.txt`, "k\n");
      yield* writeText(`${cwd}/old.txt`, "old\n");
      yield* setMode(`${cwd}/run.sh`, 0o750);
      yield* setMode(`${cwd}/key.txt`, 0o600);
      yield* setMode(`${cwd}/old.txt`, 0o644);
      yield* withFiles(
        dir,
        Effect.all([
          edit({ input: `[run.sh#${hashlineFileHash("echo\n")}]\nMV bin/run.sh\n`, cwd }),
          edit({ input: `[key.txt#${hashlineFileHash("k\n")}]\nMV old.txt\n`, cwd }),
        ]),
      );
      expect(yield* modeOf(`${cwd}/bin/run.sh`)).toBe(0o750);
      expect(yield* modeOf(`${cwd}/old.txt`)).toBe(0o600);
      expect(yield* readText(`${cwd}/old.txt`)).toBe("k\n");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves onto an existing file only after this session read all of it, and without a session at once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/source.txt`, "source\n");
        yield* writeText(`${cwd}/dest.txt`, "unread 1\nunread 2\n");
        yield* writeText(`${cwd}/bare.txt`, "bare\n");
        yield* writeText(`${cwd}/dir/keep.txt`, "keep\n");
        const mv = (session: string | undefined, dest: string) =>
          edit({
            input: `[source.txt#${hashlineFileHash("source\n")}]\nPUT 1.=1:\n+moved\nMV ${dest}\n`,
            cwd,
            ...(session === undefined ? {} : { session }),
          });
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* read({ path: "source.txt", cwd, session: "s1" });
            const unread = yield* failureOf(mv("s1", "dest.txt"));
            yield* read({ path: "dest.txt", limit: 1, cwd, session: "s1" });
            const partly = yield* failureOf(mv("s1", "dest.txt"));
            const directory = yield* failureOf(mv(undefined, "dir"));
            const files = yield* Effect.all([
              readText(`${cwd}/source.txt`),
              readText(`${cwd}/dest.txt`),
              readText(`${cwd}/dir/keep.txt`),
            ]);
            yield* read({ path: "dest.txt", cwd, session: "s1" });
            const moved = yield* mv("s1", "dest.txt");
            const bare = yield* edit({
              input: `[dest.txt#${moved.tag}]\nMV bare.txt\n`,
              cwd,
            });
            return { unread, partly, directory, files, bare: bare.path };
          }),
        );
        expect(result).toStrictEqual({
          unread:
            "dest.txt already exists and this session has not read its current version. Show it with `read`, then send the MV again.",
          partly:
            "This session has not seen line 2 of dest.txt, and `MV` replaces the whole file. Show the rest with `read` (offset=2), then send the MV again. A line longer than 30000 characters cannot be shown in full.",
          directory: "dir is a directory. Give the path of a file in it.",
          files: ["source\n", "unread 1\nunread 2\n", "keep\n"],
          bare: `${cwd}/bare.txt`,
        });
        expect(yield* exists(`${cwd}/source.txt`)).toBe(false);
        expect(yield* exists(`${cwd}/dest.txt`)).toBe(false);
        expect(yield* readText(`${cwd}/bare.txt`)).toBe("moved\n");
      }).pipe(Effect.scoped),
  );

  it.effect("leaves the source as it was when a MV cannot write its destination", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/source.txt`, "before\n");
      yield* writeText(`${cwd}/notdir`, "a file\n");
      const { result } = yield* withFiles(
        dir,
        failureOf(
          edit({
            input: `[source.txt#${hashlineFileHash("before\n")}]\nPUT 1.=1:\n+after\nMV notdir/dest.txt\n`,
            cwd,
          }),
        ),
      );
      expect(result).toMatch(
        /^notdir\/dest\.txt could not be written, so source\.txt was not moved: /u,
      );
      expect(yield* readText(`${cwd}/source.txt`)).toBe("before\n");
      expect(yield* readText(`${cwd}/notdir`)).toBe("a file\n");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the source and the destination as they were when a MV cannot remove its source",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/locked/source.txt`, "source\n");
        yield* writeText(`${cwd}/dest.txt`, "destination\n");
        yield* setMode(`${cwd}/dest.txt`, 0o640);
        yield* withMode(`${cwd}/locked`, 0o555);
        const mv = (dest: string) =>
          failureOf(
            edit({
              input: `[locked/source.txt#${hashlineFileHash("source\n")}]\nPUT 1.=1:\n+changed\nMV ${dest}\n`,
              cwd,
            }),
          );
        const { result } = yield* withFiles(dir, Effect.all([mv("dest.txt"), mv("fresh.txt")]));
        expect(result).toStrictEqual([
          expect.stringMatching(
            /^locked\/source\.txt could not be removed, so it was not moved to dest\.txt: /u,
          ),
          expect.stringMatching(
            /^locked\/source\.txt could not be removed, so it was not moved to fresh\.txt: /u,
          ),
        ]);
        expect(yield* readText(`${cwd}/locked/source.txt`)).toBe("source\n");
        expect(yield* readText(`${cwd}/dest.txt`)).toBe("destination\n");
        expect(yield* modeOf(`${cwd}/dest.txt`)).toBe(0o640);
        expect(yield* exists(`${cwd}/fresh.txt`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses lines the session's read did not show, and takes them without a session", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/f.txt`, "a\nb\nc\n");
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const { tag } = yield* read({ path: "f.txt", limit: 1, cwd, session: "s1" });
          const patch = `[f.txt#${tag}]\nPUT 3.=3:\n+C\n`;
          const refused = yield* failureOf(edit({ input: patch, cwd, session: "s1" }));
          const unchanged = yield* readText(`${cwd}/f.txt`);
          yield* edit({ input: patch, cwd });
          return { refused, unchanged };
        }),
      );
      expect(result.refused).toContain("never displayed");
      expect(result.unchanged).toBe("a\nb\nc\n");
      expect(yield* readText(`${cwd}/f.txt`)).toBe("a\nb\nC\n");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a relative path without a cwd and edits a ~/ path under the home", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/home/h.txt`, "h\n");
      const tag = hashlineFileHash("h\n");
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          failureOf(edit({ input: `[h.txt#${tag}]\nPUT 1.=1:\n+H\n` })),
          edit({ input: `[~/h.txt#${tag}]\nPUT 1.=1:\n+H\n` }),
        ]),
      );
      expect(result[0]).toBe(
        "h.txt is a relative path, and this call has no working directory; give an absolute path or one starting with `~/`.",
      );
      expect(result[1].path).toBe(`${dir}/home/h.txt`);
      expect(yield* readText(`${dir}/home/h.txt`)).toBe("H\n");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses to edit a device or to move a file onto one, and changes no file", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/f.txt`, "a\n");
      const empty = hashlineFileHash("");
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          failureOf(edit({ input: `[/dev/null#${empty}]\nPUT >$:\n+x\n`, cwd })),
          failureOf(edit({ input: `[f.txt#${hashlineFileHash("a\n")}]\nMV /dev/null\n`, cwd })),
          failureOf(edit({ input: `[/dev/null#${empty}]\nPUT >$:\n+x\n`, cwd, session: "s1" })),
        ]),
      );
      const device = (path: string) =>
        `${path} is not a regular file: it is a device, a FIFO or a socket.`;
      expect(result).toStrictEqual([device("/dev/null"), device("/dev/null"), device("/dev/null")]);
      expect(yield* readText(`${cwd}/f.txt`)).toBe("a\n");
    }).pipe(Effect.scoped),
  );

  it.effect("edits a file whose path has brackets, and refuses a stale tag for it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const file = `${cwd}/app/[slug]/page.tsx`;
      yield* writeText(file, "one\ntwo\nthree\n");
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const { tag } = yield* read({ path: "app/[slug]/page.tsx", cwd, session: "s1" });
          const edited = yield* edit({
            input: `[app/[slug]/page.tsx#${tag}]\nPUT 1.=1:\n+ONE\n`,
            cwd,
            session: "s1",
          });
          yield* writeText(file, "ONE\ntwo\nthree on disk\n");
          const stale = yield* failureOf(
            edit({
              input: `[app/[slug]/page.tsx#${edited.tag}]\nPUT 2.=2:\n+TWO\n`,
              cwd,
              session: "s1",
            }),
          );
          return { path: edited.path, stale };
        }),
      );
      expect(result).toStrictEqual({
        path: file,
        stale: `app/[slug]/page.tsx has changed on disk since the read that showed #${hashlineFileHash("ONE\ntwo\nthree\n")}. Show it again with \`read\`, then edit with the tag that read shows.`,
      });
      expect(yield* readText(file)).toBe("ONE\ntwo\nthree on disk\n");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a two-file patch before writing when a path has brackets", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      yield* writeText(`${cwd}/f.txt`, "a\n");
      yield* writeText(`${cwd}/app/[b]/y.ts`, "y\n");
      const { result } = yield* withFiles(
        dir,
        failureOf(
          edit({
            input: `[f.txt#${hashlineFileHash("a\n")}]\nPUT 1.=1:\n+A\n[app/[b]/y.ts#${hashlineFileHash("y\n")}]\nPUT 1.=1:\n+Y\n`,
            cwd,
          }),
        ),
      );
      expect(result).toBe(
        "This patch has 2 sections, for f.txt, app/[b]/y.ts; send one `[PATH#TAG]` section per edit.",
      );
      expect(yield* readText(`${cwd}/f.txt`)).toBe("a\n");
      expect(yield* readText(`${cwd}/app/[b]/y.ts`)).toBe("y\n");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses to edit a Jupyter notebook and leaves it as it was", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const notebook = `{\n "cells": [],\n "metadata": {},\n "nbformat": 4,\n "nbformat_minor": 5\n}\n`;
      yield* writeText(`${cwd}/n.ipynb`, notebook);
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const { tag } = yield* read({ path: "n.ipynb", cwd, session: "s1" });
          return yield* failureOf(
            edit({
              input: `[n.ipynb#${tag}]\nPUT 3.=3:\n+ "metadata": {"x": 1},\n`,
              cwd,
              session: "s1",
            }),
          );
        }),
      );
      expect(result).toBe(
        "n.ipynb is a Jupyter notebook, which edit cannot change. Replace the whole file with `write`.",
      );
      expect(yield* readText(`${cwd}/n.ipynb`)).toBe(notebook);
    }).pipe(Effect.scoped),
  );
});
