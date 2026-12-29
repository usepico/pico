import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import type { SessionId } from "@usepico/transcript/api";
import {
  edit,
  exists,
  failureOf,
  modeOf,
  read,
  readText,
  S1,
  setMode,
  tempDir,
  withFiles,
  withMode,
  writeText,
} from "../test/files-tools.ts";

describe("edit", () => {
  it.effect(
    "changes exactly the lines a patch targets and answers the diff and the new tag, edits a ~/ path under the home, and refuses lines the session's read did not show but takes them without a session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/f.txt`, "a\nb\nc\nd\n");
        yield* writeText(`${cwd}/unseen.txt`, "a\nb\nc\n");
        yield* writeText(`${dir}/home/h.txt`, "h\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const { tag } = yield* read({ path: "f.txt", cwd, session: S1 });
            const changed = yield* edit({
              input: `[f.txt#${tag}]\nPUT 2.=3:\n+B\n+C\n`,
              cwd,
              session: S1,
            });
            const home = yield* edit({
              input: `[~/h.txt#${hashlineFileHash("h\n")}]\nPUT 1.=1:\n+H\n`,
            });
            const shown = yield* read({ path: "unseen.txt", limit: 1, cwd, session: S1 });
            const patch = `[unseen.txt#${shown.tag}]\nPUT 3.=3:\n+C\n`;
            const refused = yield* failureOf(edit({ input: patch, cwd, session: S1 }));
            const unchanged = yield* readText(`${cwd}/unseen.txt`);
            yield* edit({ input: patch, cwd });
            return { changed, home: home.path, refused, unchanged };
          }),
        );
        const tag = hashlineFileHash("a\nB\nC\nd\n");
        expect(yield* readText(`${cwd}/f.txt`)).toBe("a\nB\nC\nd\n");
        expect(result.changed.path).toBe(`${cwd}/f.txt`);
        expect(result.changed.tag).toBe(tag);
        expect(result.changed.diff.split("\n").filter((line) => /^[-+]/u.test(line))).toStrictEqual(
          ["-2|b", "-3|c", "+2|B", "+3|C"],
        );
        expect(result.changed.text).toBe(`[f.txt#${tag}]\n1:a\n2:B\n3:C\n4:d`);
        expect(result.home).toBe(`${dir}/home/h.txt`);
        expect(yield* readText(`${dir}/home/h.txt`)).toBe("H\n");
        expect(result.refused).toContain("never displayed");
        expect(result.unchanged).toBe("a\nb\nc\n");
        expect(yield* readText(`${cwd}/unseen.txt`)).toBe("a\nb\nC\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a patch and changes no file when its tag is stale or its file changed since the session's read, it has two sections, the edit engine reads its header as another file, its path is relative without a cwd, or it names a device or a notebook",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const text = "a\nb\nc\n";
        const tag = hashlineFileHash(text);
        const kept = hashlineFileHash("line 442\n");
        expect(hashlineFileHash("line 588\n")).toBe(kept);
        const bracket = "app/[slug]/page.tsx";
        const notebook = `{\n "cells": [],\n "metadata": {},\n "nbformat": 4,\n "nbformat_minor": 5\n}\n`;
        const names = ["near.txt", "far.txt", "rem.txt", "bare.txt", "double.txt", "single.txt"];
        const others = ["stars.txt", "label.txt", "f.txt", '"f.txt"', "g.txt", "a", "app/[b]/y.ts"];
        for (const name of [...names, ...others]) yield* writeText(`${cwd}/${name}`, text);
        for (const name of ["same.txt", "failed.txt"])
          yield* writeText(`${cwd}/${name}`, "line 442\n");
        yield* writeText(`${cwd}/n.ipynb`, notebook);
        yield* writeText(`${cwd}/${bracket}`, "one\ntwo\nthree\n");
        const changes = {
          "near.txt": "a\nB on disk\nc\n",
          ...Object.fromEntries(names.slice(1).map((name) => [name, "a\nb\nC on disk\n"])),
          "same.txt": "line 588\n",
          "failed.txt": "line 588\n",
          [bracket]: "ONE\ntwo\nthree on disk\n",
        };
        const s1 = { cwd, session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            for (const path of [
              ...names.filter((name) => name !== "bare.txt"),
              "same.txt",
              "failed.txt",
              "n.ipynb",
            ])
              yield* read({ path, ...s1 });
            const shown = yield* read({ path: bracket, ...s1 });
            const edited = yield* edit({
              input: `[${bracket}#${shown.tag}]\nPUT 1.=1:\n+ONE\n`,
              ...s1,
            });
            for (const [name, content] of Object.entries(changes))
              yield* writeText(`${cwd}/${name}`, content);
            const past = yield* failureOf(read({ path: "failed.txt", offset: 2, ...s1 }));
            const refused = yield* Effect.forEach(
              [
                [`[near.txt#${tag}]\nPUT 2.=2:\n+b2\n`, s1],
                [`[far.txt#${tag}]\nPUT 1.=1:\n+A\n`, s1],
                [`[rem.txt#${tag}]\nREM\n`, s1],
                [`[bare.txt#${tag}]\nPUT 1.=1:\n+A\n`, { cwd }],
                [`["double.txt"#${tag}]\nPUT 1.=1:\n+A\n`, s1],
                [`['single.txt'#${tag}]\nPUT 1.=1:\n+A\n`, s1],
                [`[same.txt#${kept}]\nPUT >1:\n+added\n`, s1],
                [`[same.txt#${kept}]\nREM\n`, s1],
                [`[failed.txt#${kept}]\nREM\n`, s1],
                [`[${bracket}#${edited.tag}]\nPUT 2.=2:\n+TWO\n`, s1],
                [`[*** stars.txt#${tag}]\nPUT 1.=1:\n+A\n`, { cwd }],
                [`[Update File: label.txt#${tag}]\nPUT 1.=1:\n+A\n`, { cwd }],
                [`[*** Update File: "f.txt"#${tag}]\nPUT 1.=1:\n+A\n`, { cwd }],
                [`[f.txt#${tag}]\nPUT 1.=1:\n+A\n[g.txt#${tag}]\nPUT 1.=1:\n+X\n`, { cwd }],
                [`[f.txt#${tag}]\nREM\n[g.txt#${tag}]\nPUT 1.=1:\n+X\n`, { cwd }],
                [
                  `*** Begin Patch\n[a#${tag}]\nPUT 1.=1:\n+X\n[a#${tag}]\nPUT 2.=2:\n+Y\n*** End Patch\n`,
                  { cwd },
                ],
                [`[f.txt#${tag}]\nPUT 1.=1:\n+A\n[app/[b]/y.ts#${tag}]\nPUT 1.=1:\n+Y\n`, { cwd }],
                [`[h.txt#${tag}]\nPUT 1.=1:\n+H\n`, {}],
                [`[/dev/null#${hashlineFileHash("")}]\nPUT >$:\n+x\n`, { cwd }],
                [`[f.txt#${tag}]\nMV /dev/null\n`, { cwd }],
                [`[/dev/null#${hashlineFileHash("")}]\nPUT >$:\n+x\n`, s1],
                [
                  `[n.ipynb#${hashlineFileHash(notebook)}]\nPUT 3.=3:\n+ "metadata": {"x": 1},\n`,
                  s1,
                ],
              ] as const,
              ([input, where]) => failureOf(edit({ input, ...where })),
            );
            return { edited: edited.path, past, refused };
          }),
        );
        const changed = (path: string, from: string) =>
          `${path} has changed on disk since the read that showed #${from}. Show it again with \`read\`, then edit with the tag that read shows.`;
        const other = (ours: string, theirs: string) =>
          `pico/files-tools checked ${ours}, but the edit engine read the header as ${theirs}, so nothing was written. Write the header as \`read\` shows it.`;
        const sections = (paths: string) =>
          `This patch has 2 sections, for ${paths}; send one \`[PATH#TAG]\` section per edit.`;
        const device = "/dev/null is not a regular file: it is a device, a FIFO or a socket.";
        expect(result).toStrictEqual({
          edited: `${cwd}/${bracket}`,
          past: "offset 2 is past the end of failed.txt (1 lines)",
          refused: [
            ...names.map((name) => changed(name, tag)),
            changed("same.txt", kept),
            changed("same.txt", kept),
            changed("failed.txt", kept),
            changed(bracket, hashlineFileHash("ONE\ntwo\nthree\n")),
            other("*** stars.txt", "stars.txt"),
            other("Update File: label.txt", "label.txt"),
            other('*** Update File: "f.txt"', '"f.txt"'),
            sections("f.txt, g.txt"),
            sections("f.txt, g.txt"),
            sections("a, a"),
            sections("f.txt, app/[b]/y.ts"),
            "h.txt is a relative path, and this call has no working directory; give an absolute path or one starting with `~/`.",
            device,
            device,
            device,
            "n.ipynb is a Jupyter notebook, which edit cannot change. Replace the whole file with `write`.",
          ],
        });
        const disk = {
          ...Object.fromEntries([...names, ...others].map((name) => [name, text])),
          "n.ipynb": notebook,
          ...changes,
        };
        for (const [name, content] of Object.entries(disk))
          expect(yield* readText(`${cwd}/${name}`)).toBe(content);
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

  it.effect(
    "moves a file with MV and answers its new path and tag, and gives it its source's permissions, onto a new file or an existing one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/f.txt`, "a\nb\n");
        yield* writeText(`${cwd}/run.sh`, "echo\n");
        yield* writeText(`${cwd}/key.txt`, "k\n");
        yield* writeText(`${cwd}/old.txt`, "old\n");
        yield* setMode(`${cwd}/run.sh`, 0o750);
        yield* setMode(`${cwd}/key.txt`, 0o600);
        yield* setMode(`${cwd}/old.txt`, 0o644);
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            edit({
              input: `[f.txt#${hashlineFileHash("a\nb\n")}]\nPUT 1.=1:\n+A\nMV d/e.txt\n`,
              cwd,
            }),
            edit({ input: `[run.sh#${hashlineFileHash("echo\n")}]\nMV bin/run.sh\n`, cwd }),
            edit({ input: `[key.txt#${hashlineFileHash("k\n")}]\nMV old.txt\n`, cwd }),
          ]),
        );
        expect(yield* exists(`${cwd}/f.txt`)).toBe(false);
        expect(yield* readText(`${cwd}/d/e.txt`)).toBe("A\nb\n");
        expect({ path: result[0].path, tag: result[0].tag }).toStrictEqual({
          path: `${cwd}/d/e.txt`,
          tag: hashlineFileHash("A\nb\n"),
        });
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
        const mv = (session: SessionId | undefined, dest: string) =>
          edit({
            input: `[source.txt#${hashlineFileHash("source\n")}]\nPUT 1.=1:\n+moved\nMV ${dest}\n`,
            cwd,
            ...(session === undefined ? {} : { session }),
          });
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* read({ path: "source.txt", cwd, session: S1 });
            const unread = yield* failureOf(mv(S1, "dest.txt"));
            yield* read({ path: "dest.txt", limit: 1, cwd, session: S1 });
            const partly = yield* failureOf(mv(S1, "dest.txt"));
            const directory = yield* failureOf(mv(undefined, "dir"));
            const files = yield* Effect.all([
              readText(`${cwd}/source.txt`),
              readText(`${cwd}/dest.txt`),
              readText(`${cwd}/dir/keep.txt`),
            ]);
            yield* read({ path: "dest.txt", cwd, session: S1 });
            const moved = yield* mv(S1, "dest.txt");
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

  it.effect(
    "leaves the source and the destination as they were when a MV cannot remove its source, or cannot write its destination",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/source.txt`, "before\n");
        yield* writeText(`${cwd}/notdir`, "a file\n");
        yield* writeText(`${cwd}/locked/source.txt`, "source\n");
        yield* writeText(`${cwd}/dest.txt`, "destination\n");
        yield* setMode(`${cwd}/dest.txt`, 0o640);
        yield* withMode(`${cwd}/locked`, 0o555);
        const mv = (source: string, text: string, dest: string) =>
          failureOf(
            edit({
              input: `[${source}#${hashlineFileHash(text)}]\nPUT 1.=1:\n+changed\nMV ${dest}\n`,
              cwd,
            }),
          );
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            mv("locked/source.txt", "source\n", "dest.txt"),
            mv("locked/source.txt", "source\n", "fresh.txt"),
            mv("source.txt", "before\n", "notdir/dest.txt"),
          ]),
        );
        expect(result).toStrictEqual([
          expect.stringMatching(
            /^locked\/source\.txt could not be removed, so it was not moved to dest\.txt: /u,
          ),
          expect.stringMatching(
            /^locked\/source\.txt could not be removed, so it was not moved to fresh\.txt: /u,
          ),
          expect.stringMatching(
            /^notdir\/dest\.txt could not be written, so source\.txt was not moved: /u,
          ),
        ]);
        expect(yield* readText(`${cwd}/locked/source.txt`)).toBe("source\n");
        expect(yield* readText(`${cwd}/dest.txt`)).toBe("destination\n");
        expect(yield* modeOf(`${cwd}/dest.txt`)).toBe(0o640);
        expect(yield* exists(`${cwd}/fresh.txt`)).toBe(false);
        expect(yield* readText(`${cwd}/source.txt`)).toBe("before\n");
        expect(yield* readText(`${cwd}/notdir`)).toBe("a file\n");
      }).pipe(Effect.scoped),
  );
});
