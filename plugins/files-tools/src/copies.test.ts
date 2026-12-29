import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import {
  failureOf,
  readAny,
  readText,
  removeFile,
  S1,
  S2,
  tempDir,
  withFiles,
  write,
  writeText,
} from "../test/files-tools.ts";
import {
  nextOffset,
  pdf,
  pdfReader,
  reader,
  rowsOf,
  textOf,
  withReaders,
} from "../test/readers.ts";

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
    "is converted again for a later page after a copy that could not be read, and continues in the copy an offset past the end was read from",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const copy = `${dir}/copy.md`;
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.succeed(path === "demo://x" ? { path: copy } : null),
        );
        const where = { path: "demo://x", session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const asked = () => web.inputs.filter(({ path }) => path === "demo://x").length;
            yield* writeText(copy, pdf);
            const binary = yield* failureOf(readAny(where));
            yield* writeText(copy, "1\n2\n");
            const past = yield* failureOf(readAny({ ...where, offset: 9 }));
            const afterBinary = asked();
            const second = yield* textOf({ ...where, offset: 2 });
            const afterPast = asked();
            yield* writeText(copy, pdf);
            const damaged = yield* failureOf(readAny({ ...where, offset: 2 }));
            const afterDamage = asked();
            yield* failureOf(readAny({ ...where, offset: 2 }));
            return {
              failures: [binary, past, damaged],
              second,
              asks: [afterBinary, afterPast, afterDamage, asked()],
            };
          }),
          [],
          [withReaders(web)],
        );
        const unreadable = "demo://x cannot be read as text: it is binary, or it is not readable.";
        expect(result).toStrictEqual({
          failures: [unreadable, "offset 9 is past the end of demo://x (2 lines)", unreadable],
          second: "[demo://x]\n2:2",
          asks: [2, 2, 2, 3],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "continues a later page from the read that started last, not from an older one that ended after it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const name of ["old", "new"])
          yield* writeText(`${dir}/${name}.md`, `${name} 1\n${name} 2\n`);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let calls = 0;
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.gen(function* () {
            if (path !== "demo://x") return null;
            calls++;
            if (calls > 1) return { path: `${dir}/new.md` };
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(release);
            return { path: `${dir}/old.md` };
          }),
        );
        const where = { path: "demo://x", session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const older = yield* Effect.forkChild(textOf(where));
            yield* Deferred.await(started);
            const newer = yield* textOf(where);
            yield* Deferred.succeed(release, undefined);
            return [newer, yield* Fiber.join(older), yield* textOf({ ...where, offset: 2 }), calls];
          }),
          [],
          [withReaders(web)],
        );
        expect(result).toStrictEqual([
          "[demo://x]\n1:new 1\n2:new 2",
          "[demo://x]\n1:old 1\n2:old 2",
          "[demo://x]\n2:new 2",
          2,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "continues a later page in the copy a newer page was read from, when an older page read at the same time fails after it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const copy = `${dir}/copy.md`;
        yield* writeText(copy, "1\n2\n3\n");
        const olderAsked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let calls = 0;
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.gen(function* () {
            if (path !== "demo://x") return null;
            calls++;
            if (calls !== 2) return { path: copy };
            yield* Deferred.succeed(olderAsked, undefined);
            yield* Deferred.await(release);
            return null;
          }),
        );
        const where = { path: "demo://x", cwd: dir, session: S1 };
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* readAny(where);
            yield* removeFile(copy);
            const older = yield* Effect.forkChild(failureOf(readAny({ ...where, offset: 2 })));
            yield* Deferred.await(olderAsked);
            yield* writeText(copy, "1\n2\n3\n");
            const newer = yield* textOf({ ...where, offset: 2 });
            yield* Deferred.succeed(release, undefined);
            const failure = yield* Fiber.join(older);
            return [newer, failure, yield* textOf({ ...where, offset: 3 }), calls];
          }),
          [],
          [withReaders(web)],
        );
        expect(result).toStrictEqual([
          "[demo://x]\n2:2\n3:3",
          expect.stringContaining("demo://x does not exist"),
          "[demo://x]\n3:3",
          2,
        ]);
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

  it.effect(
    "continues in the copies of a session's last 100 conversions while another read is still running",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const copy = `${dir}/copy.md`;
        yield* writeText(copy, "1\n2\n");
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const web = reader("web", "demo: addresses", ({ path }) =>
          Effect.gen(function* () {
            if (path === copy) return null;
            if (path !== "demo://slow") return { path: copy };
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(release);
            return null;
          }),
        );
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            for (let n = 0; n < 100; n++) yield* readAny({ path: `demo://${n}`, session: S1 });
            const slow = yield* Effect.forkChild(
              failureOf(readAny({ path: "demo://slow", cwd: dir, session: S1 })),
            );
            yield* Deferred.await(started);
            const before = web.inputs.length;
            yield* readAny({ path: "demo://99", session: S1, offset: 2 });
            yield* readAny({ path: "demo://0", session: S1, offset: 2 });
            const asked = web.inputs.length - before;
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(slow);
            return asked;
          }),
          [],
          [withReaders(web)],
        );
        expect(result).toBe(0);
      }).pipe(Effect.scoped),
  );
});
