import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/models/testing";
import {
  askAndWait,
  exists,
  readText,
  tempDir,
  toolResults,
  withFiles,
  writeText,
} from "../test/files.ts";

const numbered = /^\[src\/a\.ts#([0-9A-F]{4})\]\n1:one\n2:two$/u;

describe("the files tools through the loop", () => {
  it.effect(
    "reads a file relative to the session's cwd, shows the model the numbered text, and stores the action and the output without the text",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/proj`;
        yield* writeText(`${cwd}/src/a.ts`, "one\ntwo\n");
        const { result: entries, bodies } = yield* withFiles(dir, askAndWait("read a", cwd), [
          [called("call_1", "read", { path: "src/a.ts" })],
          [said("好")],
        ]);
        const [result] = resultsIn(bodies[1]);
        expect(result?.failed).toBe(false);
        const tag = numbered.exec(result?.text ?? "")?.[1];
        expect(result?.text).toMatch(numbered);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: result?.text,
            action: "pico/files/read",
            output: { path: `${cwd}/src/a.ts`, tag },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows the model read, edit and write without cwd, session or a maximum line", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { bodies } = yield* withFiles(dir, askAndWait("hi", dir), [[said("好")]]);
      const schemas = toolSchemasIn(bodies[0]);
      expect(schemas.map(({ name }) => name)).toStrictEqual(["edit", "read", "write"]);
      expect(
        schemas.map(({ input }) => Object.keys(Object(Object(input).properties))),
      ).toStrictEqual([["input"], ["path", "offset", "limit"], ["path", "content"]]);
      expect(schemas.map(({ input }) => Object(input).required)).toStrictEqual([
        ["input"],
        ["path"],
        ["path", "content"],
      ]);
      const { offset, limit } = Object(Object(schemas[1]?.input).properties);
      for (const field of [offset, limit]) {
        expect(field).toMatchObject({ type: "integer" });
        expect(Object.values(field).map(String)).not.toContainEqual(
          expect.stringContaining(String(Number.MAX_SAFE_INTEGER)),
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "describes edit to the model as one file per call that may delete that file, in its text and its grammar",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { bodies } = yield* withFiles(dir, askAndWait("hi", dir), [[said("好")]]);
        const editTool = toolSchemasIn(bodies[0]).find(({ name }) => name === "edit");
        const description = String(editTool?.description);
        const grammar = String(
          Object(Object(Object(editTool?.input).properties).input).description,
        );
        expect(description).toContain("One file per call: one `[PATH#TAG]` section");
        expect(description).toContain("lines `read` has not shown are UNSEEN");
        expect(description).toContain("`REM` delete this patch's file; `MV DEST` rename");
        expect(description).toContain(
          "Cross-file move: `CUT 1* @fn` in an edit of the source, then `PUT <1 @fn` in an edit of the destination.",
        );
        expect(description.match(/^\[[^\]]+#[0-9A-F]{4}\]$/gmu)).toStrictEqual(["[greet.py#A1B2]"]);
        expect(grammar).toContain("start: begin_patch file_patch end_patch");
        expect(grammar).toContain("hunk: put_hunk | cut_hunk | rem_hunk | mv_hunk");
        expect(grammar).toContain('rem_hunk: "REM" LF');
        expect(`${description}\n${grammar}`).not.toMatch(/grep|`REM` delete file/u);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deletes a file the session read with a REM, and stores the edit action and the deleted path",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/proj`;
        const text = "old\nnotes\n";
        yield* writeText(`${cwd}/old.txt`, text);
        const { result: entries, bodies } = yield* withFiles(dir, askAndWait("drop it", cwd), [
          [called("call_1", "read", { path: "old.txt" })],
          [called("call_2", "edit", { input: `[old.txt#${hashlineFileHash(text)}]\nREM\n` })],
          [said("好")],
        ]);
        expect(yield* exists(`${cwd}/old.txt`)).toBe(false);
        expect(resultsIn(bodies[2]).find(({ call }) => call === "call_2")).toStrictEqual({
          call: "call_2",
          failed: false,
          text: "Deleted old.txt.",
        });
        expect(toolResults(entries)[1]).toStrictEqual({
          call: "call_2",
          failed: false,
          text: "Deleted old.txt.",
          action: "pico/files/edit",
          output: { path: `${cwd}/old.txt`, diff: "-1|old\n-2|notes" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("reads, edits with the tag the read showed, and writes a file in one run", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/proj`;
      const before = "alpha\nbeta\ngamma\n";
      yield* writeText(`${cwd}/a.txt`, before);
      const tag = hashlineFileHash(before);
      const { result: entries, bodies } = yield* withFiles(dir, askAndWait("go", cwd), [
        [called("call_1", "read", { path: "a.txt" })],
        [called("call_2", "edit", { input: `[a.txt#${tag}]\nPUT 2.=2:\n+BETA\n` })],
        [called("call_3", "write", { path: "b/c.txt", content: "new\n" })],
        [said("好")],
      ]);
      expect(yield* readText(`${cwd}/a.txt`)).toBe("alpha\nBETA\ngamma\n");
      expect(yield* readText(`${cwd}/b/c.txt`)).toBe("new\n");
      expect(resultsIn(bodies[3]).map(({ failed }) => failed)).toStrictEqual([false, false, false]);
      expect(
        toolResults(entries).map((data) => ({
          ...Object(data),
          output: undefined,
          text: undefined,
        })),
      ).toStrictEqual(
        ["read", "edit", "write"].map((name, at) => ({
          call: `call_${at + 1}`,
          failed: false,
          action: `pico/files/${name}`,
          output: undefined,
          text: undefined,
        })),
      );
    }).pipe(Effect.scoped),
  );
});
