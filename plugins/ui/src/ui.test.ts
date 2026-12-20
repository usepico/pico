import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  list,
  naming,
  sha256Of,
  source,
  sourceFailure,
  tempDir,
  warningsInto,
  withUi,
  writeText,
} from "../test/ui.ts";

const todoText = 'export const title = "Todo ✓";\n';
const notesText = 'export const title = "Notes";\n';

describe("pico/ui", () => {
  it.effect(
    "lists each bundle the bundles hook names, in hook order, as its plugin and the sha256 of its file, and serves each file's exact text by that sha256",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        yield* writeText(`${dir}/notes.js`, notesText);
        const { listed, todo, notes } = yield* withUi(
          [naming("todo", [`${dir}/todo.js`]), naming("notes", [`${dir}/notes.js`])],
          Effect.gen(function* () {
            return {
              listed: yield* list,
              todo: yield* source(sha256Of(todoText)),
              notes: yield* source(sha256Of(notesText)),
            };
          }),
        );
        expect(listed).toStrictEqual([
          { plugin: "acme/notes", sha256: sha256Of(notesText) },
          { plugin: "acme/todo", sha256: sha256Of(todoText) },
        ]);
        expect(todo).toBe(todoText);
        expect(notes).toBe(notesText);
      }),
  );

  it.effect("fails pico/ui/source with a message naming a sha256 that no bundle has", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/todo.js`, todoText);
      const zeros = "0".repeat(64);
      const failed = yield* withUi([naming("todo", [`${dir}/todo.js`])], sourceFailure(zeros));
      expect(failed).toBe(`no bundle has the sha256 ${zeros}`);
    }),
  );

  it.effect(
    "reads the files on each call, so after a file changes it lists the new sha256 and serves the new text, and the old sha256 no longer serves",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const file = `${dir}/todo.js`;
        yield* writeText(file, todoText);
        const changed = 'export const title = "Todo, changed";\n';
        const { before, after, text, old } = yield* withUi(
          [naming("todo", [file])],
          Effect.gen(function* () {
            const before = yield* list;
            yield* writeText(file, changed);
            return {
              before,
              after: yield* list,
              text: yield* source(sha256Of(changed)),
              old: yield* sourceFailure(sha256Of(todoText)),
            };
          }),
        );
        expect(before).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(todoText) }]);
        expect(after).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(changed) }]);
        expect(text).toBe(changed);
        expect(old).toBe(`no bundle has the sha256 ${sha256Of(todoText)}`);
      }),
  );

  it.effect(
    "leaves a bundle whose file does not exist out of pico/ui/list, with one warning naming its plugin and path however often pico/ui reads it, and lists the other bundles",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        const warnings: Array<string> = [];
        const { first, again, text } = yield* withUi(
          [naming("todo", [`${dir}/todo.js`]), naming("gone", [`${dir}/gone.js`])],
          Effect.gen(function* () {
            return {
              first: yield* list,
              again: yield* list,
              text: yield* source(sha256Of(todoText)),
            };
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const listed = [{ plugin: "acme/todo", sha256: sha256Of(todoText) }];
        expect([first, again]).toStrictEqual([listed, listed]);
        expect(text).toBe(todoText);
        expect(warnings).toStrictEqual([
          `unable to access '${dir}/gone.js': NotFound; leaving out the bundle of acme/gone`,
        ]);
      }),
  );
});
