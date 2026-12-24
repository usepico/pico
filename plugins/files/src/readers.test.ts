import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { FilesApi } from "@usepico/files/api";
import { drawn, plain } from "@usepico/images/testing";
import { untilSleeping } from "@usepico/kernel/testing";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi/testing";
import {
  askAndWait,
  edit,
  failureOf,
  read,
  readAny,
  readText,
  removeFile,
  S1,
  S2,
  tempDir,
  toolResults,
  withFiles,
  write,
  writeBytes,
  writeText,
} from "../test/files.ts";
import {
  convertedLine,
  missingReader,
  onlyReaders,
  pdfReader,
  reader,
  timeout,
  withReaders,
} from "../test/readers.ts";

const textOf = (input: typeof FilesApi.actions.read.input.Type) =>
  Effect.map(readAny(input), ({ text }) => text);

const rowsOf = (version: number, from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, at) => `${from + at}:${convertedLine(version, from + at)}`,
  );

const nextOffset = (text: string) => Number(/continue with offset=(\d+)\]/u.exec(text)?.[1]);

const pdf = "%PDF-1.7\u0000binary";

describe("a file a reader converts", () => {
  it.effect(
    "pages under the name the model gave, with the copy named only for a search, and a later page continues in the same copy without asking the reader",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/x.pdf`, pdf);
        const converter = pdfReader(dir);
        const where = { path: "x.pdf", cwd, session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const first = yield* readAny(where);
            const second = yield* readAny({ ...where, offset: nextOffset(first.text) });
            const past = yield* failureOf(readAny({ ...where, offset: 9999 }));
            return { first, second, past, again: yield* textOf(where) };
          }),
          [],
          [withReaders(converter)],
        );
        const { first, second, past, again } = result;
        const next = nextOffset(first.text);
        expect(first).toStrictEqual({
          path: `${cwd}/x.pdf`,
          text: [
            "[x.pdf]",
            ...rowsOf(1, 1, next - 1),
            "",
            `[showing lines 1-${next - 1} of 3000; continue with offset=${next}]`,
            `[to search all of it: ${converter.copies[0]}]`,
          ].join("\n"),
        });
        expect(first.text.length).toBeLessThanOrEqual(30_000);
        expect(first.text.length + `\n${rowsOf(1, next, next)[0]}`.length).toBeGreaterThan(30_000);
        expect(second).toStrictEqual({
          path: `${cwd}/x.pdf`,
          text: ["[x.pdf]", ...rowsOf(1, next, 3000)].join("\n"),
        });
        expect(past).toBe("offset 9999 is past the end of x.pdf (3000 lines)");
        expect(again.split("\n").slice(0, 2)).toStrictEqual(["[x.pdf]", ...rowsOf(2, 1, 1)]);
        expect(converter.inputs).toStrictEqual([
          { path: `${cwd}/x.pdf`, raw: false, session: S1 },
          { path: converter.copies[0], raw: false, session: S1 },
          { path: `${cwd}/x.pdf`, raw: false, session: S1 },
          { path: converter.copies[1], raw: false, session: S1 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows whole when it is short, and is searched in when one long line is cut", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const copy = `${dir}/copies/long.md`;
      yield* writeText(`${dir}/w/short.pdf`, pdf);
      yield* writeText(`${dir}/w/long.bin`, pdf);
      yield* writeText(copy, "y".repeat(40_000));
      const long = reader("demo", "bin files", ({ path }) =>
        Effect.succeed(path.endsWith(".bin") ? { path: copy } : null),
      );
      const { result } = yield* withFiles(
        dir,
        Effect.forEach(["./short.pdf", "long.bin"], (path) => textOf({ path, cwd: `${dir}/w` })),
        [],
        [withReaders(pdfReader(dir, 3), long)],
      );
      expect(result[0]).toBe(["[./short.pdf]", ...rowsOf(1, 1, 3)].join("\n"));
      const [header, line, ...notes] = result[1]?.split("\n") ?? [];
      const shown = (line?.length ?? 0) - "1:".length;
      expect([header, line, ...notes]).toStrictEqual([
        "[long.bin]",
        `1:${"y".repeat(shown)}`,
        "",
        `[line 1 cut: ${shown} of 40000 characters shown]`,
        `[to search all of it: ${copy}]`,
      ]);
      expect(result[1]?.length).toBe(30_000);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is converted again for a later page when its copy is gone, when another session or a call without one asks, and when raw or the working directory differs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const cwd of ["w", "v"]) yield* writeText(`${dir}/${cwd}/x.pdf`, pdf);
        const converter = pdfReader(dir);
        const web = reader("web", "demo: addresses", ({ path, raw }) =>
          Effect.succeed(
            path === "demo://x" ? { path: `${dir}/${raw ? "raw.txt" : "w/x.pdf"}` } : null,
          ),
        );
        yield* writeText(`${dir}/raw.txt`, "raw 1\nraw 2\n");
        const at = (more: object) =>
          Effect.map(
            textOf({ path: "x.pdf", cwd: `${dir}/w`, session: S1, offset: 2001, ...more }),
            (text) => text.split("\n")[1],
          );
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const first = yield* at({ offset: 1 });
            const kept = yield* at({});
            yield* removeFile(converter.copies[0] ?? "");
            const gone = yield* at({});
            const other = yield* at({ session: S2 });
            const bare = textOf({ path: "x.pdf", cwd: `${dir}/w`, offset: 2001 });
            const none = (yield* Effect.andThen(bare, bare)).split("\n")[1];
            const elsewhere = yield* at({ cwd: `${dir}/v` });
            const web = yield* at({ path: "demo://x", offset: 1 });
            const raw = yield* at({ path: "demo://x", offset: 2, raw: true });
            return { first, kept, gone, other, none, elsewhere, web, raw, last: yield* at({}) };
          }),
          [],
          [withReaders(converter, web)],
        );
        const line = (version: number, n: number) => rowsOf(version, n, n)[0];
        expect(result).toStrictEqual({
          first: line(1, 1),
          kept: line(1, 2001),
          gone: line(2, 2001),
          other: line(3, 2001),
          none: line(5, 2001),
          elsewhere: line(6, 2001),
          web: line(7, 1),
          raw: "2:raw 2",
          last: line(2, 2001),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves no copy behind for a later page once the file is read as it is, and records nothing that lets write replace the copy",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        yield* writeText(`${cwd}/x.pdf`, "own 1\nown 2\n");
        const copy = `${dir}/copies/x.md`;
        yield* writeText(copy, "copy 1\ncopy 2\n");
        let on = true;
        const converter = reader("demo", "PDF files", ({ path }) =>
          Effect.sync(() => (on && path.endsWith(".pdf") ? { path: copy } : null)),
        );
        const where = { path: "x.pdf", cwd, session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const converted = yield* textOf(where);
            const refused = yield* failureOf(write({ path: copy, content: "new\n", session: S1 }));
            on = false;
            return [
              converted,
              refused,
              yield* textOf(where),
              yield* textOf({ ...where, offset: 2 }),
            ];
          }),
          [],
          [withReaders(converter)],
        );
        const tag = hashlineFileHash("own 1\nown 2\n");
        expect(result).toStrictEqual([
          "[x.pdf]\n1:copy 1\n2:copy 2",
          expect.stringContaining("this session has not read its current version"),
          `[x.pdf#${tag}]\n1:own 1\n2:own 2`,
          `[x.pdf#${tag}]\n2:own 2`,
        ]);
        expect(yield* readText(copy)).toBe("copy 1\ncopy 2\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "continues in the copies of a session's last 100 conversions, and in none after the session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const copy = `${dir}/copy.md`;
        yield* writeText(copy, "1\n2\n");
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.succeed(path.startsWith("demo://") ? { path: copy } : null),
        );
        const asked = (n: number, offset?: number) =>
          Effect.gen(function* () {
            const before = web.inputs.length;
            yield* readAny({
              path: `demo://${n}`,
              session: S1,
              ...(offset === undefined ? {} : { offset }),
            });
            return web.inputs.length > before;
          });
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            for (let n = 0; n <= 100; n++) yield* asked(n);
            const kept = [yield* asked(1, 2), yield* asked(100, 2), yield* asked(0, 2)];
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            return [...kept, yield* asked(100, 2)];
          }),
          [],
          [withReaders(web)],
        );
        expect(result).toStrictEqual([false, false, true, true]);
      }).pipe(Effect.scoped),
  );
});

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
          `${FilesApi.actions.read.description} Also reads: PDF files, as text; PNG, JPEG, GIF and WebP images, shown as images.`,
        );
        const text = `[x.pdf]\n${rowsOf(1, 1, 1)[0]}`;
        expect(resultsIn(bodies[1])).toStrictEqual([{ call: "call_1", failed: false, text }]);
        expect(toolResults(entries)).toMatchObject([{ text, output: { path: `${dir}/x.pdf` } }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the action's own when no reader is registered, and read then names an image as one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeBytes(`${dir}/pic.png`, yield* drawn(plain(8, 6)));
        const { bodies } = yield* withFiles(
          dir,
          askAndWait("look", dir),
          [[called("call_1", "read", { path: "pic.png" })], [said("好")]],
          [onlyReaders([])],
        );
        const read = toolSchemasIn(bodies[0]).find(({ name }) => name === "read");
        expect(read?.description).toBe(FilesApi.actions.read.description);
        expect(resultsIn(bodies[1])).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            text: "read (pico/files/read) failed: pic.png cannot be read as text: it is a PNG image.",
          },
        ]);
      }).pipe(Effect.scoped),
  );
});
