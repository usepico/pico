import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { drawn, plain } from "@usepico/images/testing";
import { untilSleeping } from "@usepico/kernel/testing";
import { ActionFailed } from "@usepico/kernel-api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi-providers/testing";
import {
  askAndWait,
  createS1,
  edit,
  failureOf,
  read,
  readAny,
  readText,
  S1,
  tempDir,
  toolResults,
  withFiles,
  writeBytes,
  writeText,
} from "../test/files-tools.ts";
import {
  describing,
  missingReader,
  onlyReaders,
  pdf,
  pdfReader,
  reader,
  rowsOf,
  textOf,
  timeout,
  withReaders,
} from "../test/readers.ts";

describe("read with readers", () => {
  it.effect(
    "reads what no reader takes as before, with a tag edit accepts, and skips the readers of an existing file when raw is true",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/a.ts`, "one\ntwo\n");
        yield* writeText(`${cwd}/notes.pdf`, "plain\n");
        yield* writeText(`${cwd}/x.pdf`, pdf);
        const converter = pdfReader(dir);
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const plain = yield* read({ path: "a.ts", cwd, session: S1 });
            const input = `[a.ts#${plain.tag}]\nPUT 1.=1:\n+ONE\n`;
            yield* edit({ input, cwd, session: S1 });
            const asked = converter.inputs.length;
            const notes = yield* read({ path: "notes.pdf", raw: true, cwd, session: S1 });
            const binary = yield* failureOf(read({ path: "./x.pdf", raw: true, cwd, session: S1 }));
            return { plain, notes, binary, more: converter.inputs.length - asked };
          }),
          [],
          [withReaders(converter)],
        );
        const tag = hashlineFileHash("one\ntwo\n");
        const notesTag = hashlineFileHash("plain\n");
        expect(result).toStrictEqual({
          plain: { path: `${cwd}/a.ts`, tag, text: `[a.ts#${tag}]\n1:one\n2:two` },
          notes: {
            path: `${cwd}/notes.pdf`,
            tag: notesTag,
            text: `[notes.pdf#${notesTag}]\n1:plain`,
          },
          binary: "./x.pdf cannot be read as text: it is binary, or it is not readable.",
          more: 0,
        });
        expect(yield* readText(`${cwd}/a.ts`)).toBe("ONE\ntwo\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks every reader about the path another one answered, shows text and an image under the name the model gave, with and without a cwd, and asks no other reader for the file when raw is true",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/dl/r.pdf`, "the original\n");
        yield* writeBytes(`${dir}/dl/pic`, yield* drawn(plain(8, 6)));
        yield* writeBytes(`${dir}/dl/cut`, (yield* drawn(plain(8, 6))).subarray(0, 40));
        const converter = pdfReader(dir, 1);
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.succeed(
            path.startsWith("demo://") ? { path: `${dir}/dl/${path.slice(7)}` } : null,
          ),
        );
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* createS1(dir);
            const converted = yield* readAny({ path: "demo://r.pdf", session: S1 });
            const image = yield* readAny({ path: "demo://pic", cwd: dir, session: S1 });
            const cut = yield* failureOf(readAny({ path: "demo://cut", session: S1 }));
            const asked = [web.inputs.length, converter.inputs.length];
            const raw = yield* readAny({ path: "demo://r.pdf", raw: true, session: S1 });
            const inputs = [...web.inputs.slice(asked[0]), ...converter.inputs.slice(asked[1])];
            return { converted, image, cut, raw, inputs };
          }),
          [],
          [withReaders(converter, web)],
        );
        expect(result).toStrictEqual({
          converted: { path: "demo://r.pdf", text: `[demo://r.pdf]\n${rowsOf(1, 1, 1)[0]}` },
          image: { path: "demo://pic", text: "PNG image, 8x6", images: [expect.anything()] },
          cut: "demo://cut cannot be read as an image: the image could not be decoded.",
          raw: { path: "demo://r.pdf", text: "[demo://r.pdf]\n1:the original" },
          inputs: [
            { path: "demo://r.pdf", raw: true, session: S1 },
            { path: "demo://r.pdf", raw: true, session: S1 },
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hands a reader the text it was given for a path that is missing or too long to be one, and fails as without readers when none takes it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const long = `demo://${"l".repeat(5000)}`;
        const none = reader("web", "nothing", () => Effect.succeed(null));
        const { result } = yield* withFiles(
          dir,
          Effect.forEach(["demo://r", "gone.txt", long, ".", "/dev/null"], (path) =>
            failureOf(readAny({ path, cwd: dir })),
          ),
          [],
          [withReaders(none)],
        );
        expect(none.inputs.map(({ path }) => path)).toStrictEqual([
          "demo://r",
          "gone.txt",
          long,
          dir,
        ]);
        expect(result).toStrictEqual([
          expect.stringMatching(/^demo:\/\/r does not exist\./u),
          expect.stringMatching(/^gone\.txt does not exist\./u),
          `${long} cannot be read as text: it is binary, or it is not readable.`,
          ". is a directory. Give the path of a file in it.",
          "/dev/null is not a regular file: it is a device, a FIFO or a socket.",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "follows 5 path answers and fails on the next one, naming the path the model gave and the readers that answered, and then reads another file",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const name of ["a.ts", "self.bad", "ping.bad", "pong.bad", "end.txt"])
          yield* writeText(`${dir}/${name}`, "text\n");
        const chain = reader("chain", "step: addresses", ({ path }) => {
          const left = path.startsWith("step://") ? Number(path.slice(7)) : undefined;
          return Effect.succeed(
            left === undefined
              ? null
              : { path: left === 1 ? `${dir}/end.txt` : `step://${left - 1}` },
          );
        });
        const self = reader("demo", "bad files", ({ path }) =>
          Effect.succeed(
            path.endsWith("self.bad")
              ? { path }
              : path.endsWith("ping.bad")
                ? { path: `${dir}/pong.bad` }
                : null,
          ),
        );
        const pong = reader("web", "pong", ({ path }) =>
          Effect.succeed(path.endsWith("pong.bad") ? { path: `${dir}/ping.bad` } : null),
        );
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const five = yield* textOf({ path: "step://5", session: S1 });
            const failures = yield* Effect.forEach(["step://6", "self.bad", "ping.bad"], (path) =>
              failureOf(readAny({ path, cwd: dir, session: S1 })),
            );
            return { five, failures, next: yield* textOf({ path: "a.ts", cwd: dir, session: S1 }) };
          }),
          [],
          [withReaders(chain, self, pong)],
        );
        const tooMany = (path: string, readers: string) =>
          `${path} cannot be read: too many path answers from ${readers}; one read follows at most 5.`;
        expect(result).toStrictEqual({
          five: "[step://5]\n1:text",
          failures: [
            tooMany("step://6", "acme/readers/chain"),
            tooMany("self.bad", "acme/readers/demo"),
            tooMany("ping.bad", "acme/readers/demo and acme/readers/web"),
          ],
          next: `[a.ts#${hashlineFileHash("text\n")}]\n1:text`,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the reader's message, in which the name the model gave replaces the path, and says what a reader answered that is no answer or no file",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        for (const name of ["cost$&.pdf", "text.pdf", "gone.pdf", "near.pdf", "notes.txt"])
          yield* writeText(`${cwd}/${name}`, "own text\n");
        const answers: Record<string, { text: string } | { path: string }> = {
          "text.pdf": { text: "no images" },
          "gone.pdf": { path: `${dir}/gone.md` },
          "near.pdf": { path: "notes.txt" },
        };
        const broken = reader("pdf", "PDF files", ({ path }) => {
          const name = path.split("/").at(-1) ?? "";
          return name.startsWith("cost")
            ? ActionFailed.failed(`${path} is encrypted`)
            : Effect.succeed(answers[name] ?? null);
        });
        const { result } = yield* withFiles(
          dir,
          Effect.forEach(["cost$&.pdf", "text.pdf", "gone.pdf", "near.pdf"], (path) =>
            failureOf(readAny({ path, cwd, session: S1 })),
          ),
          [],
          [withReaders(broken)],
        );
        expect(result).toStrictEqual([
          "cost$&.pdf is encrypted",
          expect.stringMatching(
            /^text\.pdf cannot be read: acme\/readers\/pdf answered an output that does not match a reader's answer: [^\n]*images[^\n]*$/u,
          ),
          `gone.pdf cannot be read: acme/readers/pdf answered ${dir}/gone.md, which is not a readable file.`,
          "near.pdf cannot be read: acme/readers/pdf answered notes.txt, which is not a readable file.",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("fails when a reader times out or its action does not exist", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/a.ts`, "text\n");
      const slow = reader("demo", "nothing", () => Effect.never);
      const readA = failureOf(readAny({ path: "a.ts", cwd: dir }));
      const late = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const reading = yield* Effect.forkChild(readA);
          yield* untilSleeping(Duration.toMillis(timeout));
          yield* TestClock.adjust(timeout);
          return yield* Fiber.join(reading);
        }),
        [],
        [withReaders(slow)],
      );
      const gone = yield* withFiles(dir, readA, [], [onlyReaders([missingReader])]);
      expect(late.result).toBe("acme/readers/demo timed out after 3s");
      expect(gone.result).toContain("acme/gone/read not found");
    }).pipe(Effect.scoped),
  );

  it.effect("ends a reader that reads its own path through read, and then reads another file", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/x.pdf`, "text\n");
      yield* writeText(`${dir}/a.ts`, "text\n");
      const recursive = reader("demo", "PDF files", ({ path }) =>
        path.endsWith(".pdf") ? Effect.as(readAny({ path }), null) : Effect.succeed(null),
      );
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const failure = yield* failureOf(readAny({ path: "x.pdf", cwd: dir, session: S1 }));
          return [failure, yield* textOf({ path: "a.ts", cwd: dir, session: S1 })];
        }),
        [],
        [withReaders(recursive)],
      );
      expect(result).toStrictEqual([
        expect.stringContaining("past the maximum depth of 16"),
        `[a.ts#${hashlineFileHash("text\n")}]\n1:text`,
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("read's description", () => {
  it.effect(
    "ends with what the readers read, in the order read asks them, and the model's read of a converted file stores its path without a tag",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/x.pdf`, pdf);
        const { result: entries, bodies } = yield* withFiles(
          dir,
          askAndWait("read x", dir),
          [[called("call_1", "read", { path: "x.pdf" })], [said("好")]],
          [withReaders(pdfReader(dir, 1))],
        );
        const description = toolSchemasIn(bodies[0]).find(
          ({ name }) => name === "read",
        )?.description;
        expect(description).toBe(
          `${FilesToolsApi.actions.read.description} Also reads: PDF files, as text; PNG, JPEG, GIF and WebP images, shown as images.`,
        );
        const text = `[x.pdf]\n${rowsOf(1, 1, 1)[0]}`;
        expect(resultsIn(bodies[1])).toStrictEqual([{ call: "call_1", failed: false, text }]);
        expect(toolResults(entries)).toMatchObject([{ text, output: { path: `${dir}/x.pdf` } }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "adds what the readers read to the description it received and leaves edit and write as they came",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { bodies } = yield* withFiles(
          dir,
          askAndWait("hi", dir),
          [[said("好")]],
          [describing, withReaders(pdfReader(dir, 1))],
        );
        expect(
          toolSchemasIn(bodies[0]).map(({ name, description }) => [name, description]),
        ).toStrictEqual([
          ["edit", "Custom edit."],
          [
            "read",
            "Custom read. Also reads: PDF files, as text; PNG, JPEG, GIF and WebP images, shown as images.",
          ],
          ["write", "Custom write."],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the action's own when no reader is registered, and read then shows text with a tag edit accepts and names an image as one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeBytes(`${dir}/pic.png`, yield* drawn(plain(8, 6)));
        yield* writeText(`${dir}/a.ts`, "one\ntwo\n");
        const { result: text, bodies } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const text = yield* read({ path: "a.ts", cwd: dir, session: S1 });
            const input = `[a.ts#${text.tag}]\nPUT 1.=1:\n+ONE\n`;
            yield* edit({ input, cwd: dir, session: S1 });
            yield* askAndWait("look", dir);
            return text;
          }),
          [[called("call_1", "read", { path: "pic.png" })], [said("好")]],
          [onlyReaders([])],
        );
        const tag = hashlineFileHash("one\ntwo\n");
        expect(text).toStrictEqual({
          path: `${dir}/a.ts`,
          tag,
          text: `[a.ts#${tag}]\n1:one\n2:two`,
        });
        expect(yield* readText(`${dir}/a.ts`)).toBe("ONE\ntwo\n");
        const shown = toolSchemasIn(bodies[0]).find(({ name }) => name === "read");
        expect(shown?.description).toBe(FilesToolsApi.actions.read.description);
        expect(resultsIn(bodies[1])).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            text: "read (pico/files-tools/read) failed: pic.png cannot be read as text: it is a PNG image.",
          },
        ]);
      }).pipe(Effect.scoped),
  );
});
