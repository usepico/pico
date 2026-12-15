import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { FilesApi } from "@pico/plugin-files/api";
import { failureOf, readText, tempDir, withFiles, writeText } from "../test/files.ts";

const read = (input: typeof FilesApi.actions.read.input.Type) =>
  Actions.call(FilesApi.actions.read, input);

const write = (input: typeof FilesApi.actions.write.input.Type) =>
  Actions.call(FilesApi.actions.write, input);

const notRead =
  "f.txt already exists and this session has not read its current version. Show it with `read`, then write again, or change part of it with `edit`.";

describe("write", () => {
  it.effect("creates a file and its missing directories with the exact content", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const content = "første linje\nsecond\n";
      const { result } = yield* withFiles(
        dir,
        write({ path: "a/b/new.txt", content, cwd, session: "s1" }),
      );
      expect(yield* readText(`${cwd}/a/b/new.txt`)).toBe(content);
      const tag = hashlineFileHash(content);
      expect(result).toStrictEqual({
        path: `${cwd}/a/b/new.txt`,
        tag,
        created: true,
        text: `[a/b/new.txt#${tag}]\nWrote 21 bytes to a/b/new.txt`,
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces a file only after this session read all of it, and without a session at once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/f.txt`, "old 1\nold 2\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const unread = yield* failureOf(
              write({ path: "f.txt", content: "s1\n", cwd, session: "s1" }),
            );
            const afterUnread = yield* readText(`${cwd}/f.txt`);
            yield* read({ path: "f.txt", limit: 1, cwd, session: "s1" });
            const partly = yield* failureOf(
              write({ path: "f.txt", content: "s1\n", cwd, session: "s1" }),
            );
            const afterPartly = yield* readText(`${cwd}/f.txt`);
            yield* read({ path: "f.txt", cwd, session: "s1" });
            const otherSession = yield* failureOf(
              write({ path: "f.txt", content: "s2\n", cwd, session: "s2" }),
            );
            const afterOther = yield* readText(`${cwd}/f.txt`);
            const written = yield* write({ path: "f.txt", content: "s1\n", cwd, session: "s1" });
            const afterWritten = yield* readText(`${cwd}/f.txt`);
            const direct = yield* write({ path: "f.txt", content: "direct\n", cwd });
            return {
              unread,
              afterUnread,
              partly,
              afterPartly,
              otherSession,
              afterOther,
              created: [written.created, direct.created],
              afterWritten,
            };
          }),
        );
        expect(result).toStrictEqual({
          unread: notRead,
          afterUnread: "old 1\nold 2\n",
          partly:
            "This session has not seen line 2 of f.txt, and `write` replaces the whole file. Show the rest with `read` (offset=2), then write again, or change part of it with `edit`. A line longer than 30000 characters cannot be shown in full.",
          afterPartly: "old 1\nold 2\n",
          otherSession: notRead,
          afterOther: "old 1\nold 2\n",
          created: [false, false],
          afterWritten: "s1\n",
        });
        expect(yield* readText(`${cwd}/f.txt`)).toBe("direct\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses to replace a file whose content changed after the session read it, also when its tag did not",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        expect(hashlineFileHash("line 442\n")).toBe(hashlineFileHash("line 588\n"));
        yield* writeText(`${cwd}/f.txt`, "line 442\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* read({ path: "f.txt", cwd, session: "s1" });
            yield* writeText(`${cwd}/f.txt`, "line 588\n");
            return yield* failureOf(
              write({ path: "f.txt", content: "mine\n", cwd, session: "s1" }),
            );
          }),
        );
        expect(result).toBe(notRead);
        expect(yield* readText(`${cwd}/f.txt`)).toBe("line 588\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "writes a ~/ path under the home without a cwd, and refuses a relative path and a directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            write({ path: "~/notes/n.txt", content: "n\n" }),
            failureOf(write({ path: "n.txt", content: "n\n" })),
            failureOf(write({ path: "~/notes", content: "n\n" })),
          ]),
        );
        expect(result[0].path).toBe(`${dir}/home/notes/n.txt`);
        expect(yield* readText(`${dir}/home/notes/n.txt`)).toBe("n\n");
        expect(result[1]).toBe(
          "n.txt is a relative path, and this call has no working directory; give an absolute path or one starting with `~/`.",
        );
        expect(result[2]).toBe("~/notes is a directory. Give the path of a file in it.");
      }).pipe(Effect.scoped),
  );

  // /dev/null comes first: before this check, a session's write to /dev/zero never ends.
  it.effect("refuses to write to a device, with or without a session", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          failureOf(write({ path: "/dev/null", content: "x\n" })),
          failureOf(write({ path: "/dev/zero", content: "x\n", session: "s1" })),
        ]),
      );
      expect(result).toStrictEqual([
        "/dev/null is not a regular file: it is a device, a FIFO or a socket.",
        "/dev/zero is not a regular file: it is a device, a FIFO or a socket.",
      ]);
    }).pipe(Effect.scoped),
  );
});
