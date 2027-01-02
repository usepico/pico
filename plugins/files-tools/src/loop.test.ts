import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi-providers/testing";
import {
  askAndWait,
  exists,
  tempDir,
  toolResults,
  withFiles,
  writeText,
} from "../test/files-tools.ts";

const numbered = /^\[src\/a\.ts#([0-9A-F]{4})\]\n1:one\n2:two$/u;

describe("the files tools through the loop", () => {
  it.effect(
    "reads a file relative to the session's cwd, shows the model the numbered text, and stores the action and the output without the text, also for a REM that deletes the file the session read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/proj`;
        const text = "one\ntwo\n";
        yield* writeText(`${cwd}/src/a.ts`, text);
        const { result: entries, bodies } = yield* withFiles(dir, askAndWait("read a", cwd), [
          [called("call_1", "read", { path: "src/a.ts" })],
          [called("call_2", "edit", { input: `[src/a.ts#${hashlineFileHash(text)}]\nREM\n` })],
          [said("好")],
        ]);
        expect(yield* exists(`${cwd}/src/a.ts`)).toBe(false);
        const [shown, deleted] = resultsIn(bodies[2]);
        expect(shown?.text).toMatch(numbered);
        const tag = numbered.exec(shown?.text ?? "")?.[1];
        expect([shown, deleted]).toStrictEqual([
          { call: "call_1", failed: false, text: shown?.text },
          { call: "call_2", failed: false, text: "Deleted src/a.ts." },
        ]);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: shown?.text,
            action: "pico/files-tools/read",
            output: { path: `${cwd}/src/a.ts`, tag },
          },
          {
            call: "call_2",
            failed: false,
            text: "Deleted src/a.ts.",
            action: "pico/files-tools/edit",
            output: { path: `${cwd}/src/a.ts`, diff: "-1|one\n-2|two" },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the model read, edit and write without cwd, session or a maximum line, and describes edit as one file per call that may delete that file, in its text and its grammar",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { bodies } = yield* withFiles(dir, askAndWait("hi", dir), [[said("好")]]);
        const schemas = toolSchemasIn(bodies[0]);
        expect(schemas.map(({ name }) => name)).toStrictEqual(["edit", "read", "write"]);
        expect(
          schemas.map(({ input }) => Object.keys(Object(Object(input).properties))),
        ).toStrictEqual([["input"], ["path", "offset", "limit", "raw"], ["path", "content"]]);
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
        const description = String(schemas[0]?.description);
        const grammar = String(
          Object(Object(Object(schemas[0]?.input).properties).input).description,
        );
        expect(description).toContain("One file per call: one `[PATH#TAG]` section");
        expect(description).toContain("lines `read` has not shown are UNSEEN");
        expect(description).toContain("`REM` delete this patch's file; `MV DEST` rename");
        expect(description).toContain(
          "Cross-file move: `CUT 1* @fn` in an edit of the source, then `PUT <1 @fn` in an edit of the destination.",
        );
        expect(description.match(/^\[[^\]]+#[0-9A-F]{4}\]$/gmu)).toStrictEqual(["[greet.py#A1B2]"]);
        expect(grammar).toContain("start: begin_patch file_patch\nbegin_patch:");
        expect(grammar).toContain("hunk: put_hunk | cut_hunk | rem_hunk | mv_hunk");
        expect(grammar).toContain('rem_hunk: "REM" LF');
        expect(`${description}\n${grammar}`).not.toMatch(/grep|`REM` delete file/u);
      }).pipe(Effect.scoped),
  );
});
