import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  failing,
  list,
  naming,
  relative,
  removed,
  sha256Of,
  source,
  sourceFailure,
  tempDir,
  warningsInto,
  withUi,
  writeBytes,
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
      expect(failed).toBe(`no such bundle: ${zeros}`);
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
        expect(old).toBe(`no such bundle: ${sha256Of(todoText)}`);
      }),
  );

  it.effect(
    "runs the bundles hook on each call, so after a plugin names another file it lists and serves that file instead",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        yield* writeText(`${dir}/notes.js`, notesText);
        const files = [`${dir}/todo.js`];
        const { before, after, text } = yield* withUi(
          [naming("todo", files)],
          Effect.gen(function* () {
            const before = yield* list;
            files[0] = `${dir}/notes.js`;
            return { before, after: yield* list, text: yield* source(sha256Of(notesText)) };
          }),
        );
        expect(before).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(todoText) }]);
        expect(after).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(notesText) }]);
        expect(text).toBe(notesText);
      }),
  );

  it.effect(
    "lists and serves the other bundles when a bundles handler fails or names a relative path, and warns only that the hook skipped those handlers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        const warnings: Array<string> = [];
        const { listed, text } = yield* withUi(
          [failing, naming("todo", [`${dir}/todo.js`]), relative],
          Effect.gen(function* () {
            return { listed: yield* list, text: yield* source(sha256Of(todoText)) };
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(listed).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(todoText) }]);
        expect(text).toBe(todoText);
        expect(warnings.map((warning) => warning.replace(/;.*/su, "")).toSorted()).toStrictEqual([
          "the pico/ui/bundles handler of acme/failing failed",
          "the pico/ui/bundles handler of acme/failing failed",
          "the pico/ui/bundles handler of acme/relative failed",
          "the pico/ui/bundles handler of acme/relative failed",
        ]);
      }),
  );

  it.effect(
    "serves a file that starts with a UTF-8 byte order mark with the mark kept, so the text encodes to the bytes pico/ui/list hashed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(todoText)]);
        yield* writeBytes(`${dir}/todo.js`, bytes);
        const { listed, text } = yield* withUi(
          [naming("todo", [`${dir}/todo.js`])],
          Effect.gen(function* () {
            return { listed: yield* list, text: yield* source(sha256Of(bytes)) };
          }),
        );
        expect(listed).toStrictEqual([{ plugin: "acme/todo", sha256: sha256Of(bytes) }]);
        expect(new TextEncoder().encode(text)).toStrictEqual(bytes);
      }),
  );

  it.effect(
    "leaves a bundle whose file does not exist out of pico/ui/list, with one warning naming its plugin and path while it stays missing and another when it goes missing again after it read, and lists the other bundles",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        const warnings: Array<string> = [];
        const todo = { plugin: "acme/todo", sha256: sha256Of(todoText) };
        const gone = { plugin: "acme/gone", sha256: sha256Of(notesText) };
        const { missing, again, text, back, lost } = yield* withUi(
          [naming("todo", [`${dir}/todo.js`]), naming("gone", [`${dir}/gone.js`])],
          Effect.gen(function* () {
            const missing = yield* list;
            const again = yield* list;
            const text = yield* source(sha256Of(todoText));
            yield* writeText(`${dir}/gone.js`, notesText);
            const back = yield* list;
            yield* removed(`${dir}/gone.js`);
            return { missing, again, text, back, lost: yield* list };
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect([missing, again, back, lost]).toStrictEqual([[todo], [todo], [gone, todo], [todo]]);
        expect(text).toBe(todoText);
        const warning = `unable to access '${dir}/gone.js': NotFound; leaving out the bundle of acme/gone`;
        expect(warnings).toStrictEqual([warning, warning]);
      }),
  );
  it.effect(
    "leaves a bundle whose bytes are not UTF-8 out of pico/ui/list, with one warning naming its plugin and path, and lists the other bundles",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/todo.js`, todoText);
        yield* writeBytes(
          `${dir}/notes.js`,
          new Uint8Array([0x2f, 0x2f, 0xff, 0x0a, ...new TextEncoder().encode(notesText)]),
        );
        const warnings: Array<string> = [];
        const listed = yield* withUi(
          [naming("todo", [`${dir}/todo.js`]), naming("notes", [`${dir}/notes.js`])],
          Effect.gen(function* () {
            return [yield* list, yield* list];
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const todo = { plugin: "acme/todo", sha256: sha256Of(todoText) };
        expect(listed).toStrictEqual([[todo], [todo]]);
        expect(warnings).toStrictEqual([
          `unable to read '${dir}/notes.js': stream did not contain valid UTF-8; leaving out the bundle of acme/notes`,
        ]);
      }),
  );

  it.effect(
    "warns once for each plugin that names a file that does not exist, though two plugins name the same one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const file = `${dir}/shared.js`;
        const warnings: Array<string> = [];
        const listed = yield* withUi(
          [naming("notes", [file]), naming("gone", [file])],
          Effect.gen(function* () {
            return [yield* list, yield* list];
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(listed).toStrictEqual([[], []]);
        expect(warnings.toSorted()).toStrictEqual([
          `unable to access '${file}': NotFound; leaving out the bundle of acme/gone`,
          `unable to access '${file}': NotFound; leaving out the bundle of acme/notes`,
        ]);
      }),
  );
});
