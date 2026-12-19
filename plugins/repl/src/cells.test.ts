import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { cell, probePlugin, S1, S2, tempDir, withKernel } from "../test/repl.ts";

describe("a cell", () => {
  it.live(
    "keeps its top-level names for later cells of its session only, and the first cell after reset: true lists the names the old kernel had",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.all([
            cell(S1, dir, "const x = 41"),
            cell(S1, dir, "x + 1"),
            cell(S2, dir, "typeof x"),
            cell(S1, dir, "typeof x", { reset: true }),
            cell(S1, dir, "typeof x"),
          ]),
        );
        expect(result).toStrictEqual([
          { failed: false, text: "[ok]" },
          { failed: false, text: "42\n[ok]" },
          { failed: false, text: '"undefined"\n[ok]' },
          {
            failed: false,
            text: '[kernel restarted; these names from the previous kernel are gone: x]\n"undefined"\n[ok]',
          },
          { failed: false, text: '"undefined"\n[ok]' },
        ]);
      }).pipe(Effect.scoped),
  );

  it.live(
    "answers what it printed and the value of its last expression, awaited when it is a promise, keeps the last 30000 characters of output, and fails with the error it throws",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.all([
            cell(
              S1,
              dir,
              'console.log("a"); console.error("b"); process.stdout.write("c\\n"); 1 + 1',
            ),
            cell(S1, dir, 'console.log("x".repeat(40000) + "end")'),
            cell(S1, dir, 'console.log("before"); throw new Error("the printer is out of ink")'),
            cell(S1, dir, "Promise.resolve(7)"),
          ]),
        );
        const [printed, long, threw, promised] = result;
        expect(promised).toStrictEqual({ failed: false, text: "7\n[ok]" });
        expect(printed).toStrictEqual({ failed: false, text: "a\nb\nc\n2\n[ok]" });
        expect(long?.failed).toBe(false);
        const [cutLine, output, ok] = (long?.text ?? "").split("\n");
        expect(cutLine).toBe("[10004 earlier characters cut]");
        expect(output).toBe(`${"x".repeat(30000 - 4)}end`);
        expect(ok).toBe("[ok]");
        expect(threw?.failed).toBe(true);
        expect(threw?.text).toMatch(/^before\nError: the printer is out of ink\n {4}at /u);
      }).pipe(Effect.scoped),
  );

  it.live(
    "that runs past its timeout fails after about that many seconds, and the next cell runs on a new kernel and lists the names it lost",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.gen(function* () {
            yield* cell(S1, dir, "const kept = 1");
            const from = yield* Clock.currentTimeMillis;
            const spun = yield* cell(S1, dir, "while (true) {}", { timeout: 2 });
            const took = (yield* Clock.currentTimeMillis) - from;
            const next = yield* cell(S1, dir, "typeof kept");
            return { spun, took, next };
          }),
        );
        expect(result.spun).toStrictEqual({
          failed: true,
          text: "[timed out after 2s of kernel compute; the kernel was killed and the next cell starts a new one]",
        });
        expect(result.took).toBeGreaterThanOrEqual(2000);
        expect(result.took).toBeLessThan(4000);
        expect(result.next).toStrictEqual({
          failed: false,
          text: '[kernel restarted; these names from the previous kernel are gone: kept]\n"undefined"\n[ok]',
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "keeps the last 30000 characters of what it printed and its value or error together, and shows the value of a trailing assignment but not of a trailing declaration",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.all([
            cell(S1, dir, '"A".repeat(35000) + "TAIL"'),
            cell(S1, dir, 'console.log("p".repeat(29900)); "v".repeat(1000)'),
            cell(S1, dir, "let n = 1; n = 42"),
            cell(S1, dir, "let m = 1"),
            cell(S1, dir, "let q = 1, r = 2"),
            cell(S1, dir, "const { a } = { a: 3 }"),
            cell(S1, dir, "class C {}"),
            cell(S1, dir, "r = 7"),
            cell(S1, dir, 'throw "x".repeat(40000) + "TAIL"'),
            cell(S1, dir, 'throw new Error("x".repeat(40000) + "TAIL")'),
          ]),
        );
        const [value, both, ...others] = result;
        const rest = others.slice(0, -2);
        const [thrown, error] = others.slice(-2);
        // A long line as its first character and its length, so that a failure prints short.
        const runs = (text = "") =>
          text.split("\n").map((line) => (line.startsWith("[") ? line : [line[0], line.length]));
        // The value prints with its quotes: 35004 characters and 2 quotes, of which 5006 go.
        expect(runs(value?.text)).toStrictEqual([
          "[5006 earlier characters cut]",
          ["A", 30000],
          "[ok]",
        ]);
        expect(value?.text.endsWith('ATAIL"\n[ok]')).toBe(true);
        // 29900 printed, a newline, and the 1002 characters of the value: 903 go.
        expect(runs(both?.text)).toStrictEqual([
          "[903 earlier characters cut]",
          ["p", 28997],
          ['"', 1002],
          "[ok]",
        ]);
        expect(both?.text.endsWith(`p\n"${"v".repeat(1000)}"\n[ok]`)).toBe(true);
        expect(rest).toStrictEqual([
          { failed: false, text: "42\n[ok]" },
          { failed: false, text: "[ok]" },
          { failed: false, text: "[ok]" },
          { failed: false, text: "[ok]" },
          { failed: false, text: "[ok]" },
          { failed: false, text: "7\n[ok]" },
        ]);
        // "Uncaught " and the quoted 40004 characters: 40015, of which 10015 go.
        expect(thrown?.failed).toBe(true);
        expect(runs(thrown?.text)).toStrictEqual(["[10015 earlier characters cut]", ["x", 30000]]);
        expect(thrown?.text.endsWith('xTAIL"')).toBe(true);
        const [errorCut = "", ...errorKept] = (error?.text ?? "").split("\n");
        expect(error?.failed).toBe(true);
        expect(errorCut).toMatch(/^\[\d+ earlier characters cut\]$/u);
        expect(errorKept.join("\n")).toHaveLength(30000);
        expect(errorKept[0]?.endsWith("xTAIL")).toBe(true);
        expect(errorKept[1]).toMatch(/^ {4}at /u);
      }).pipe(Effect.scoped),
  );

  it.live(
    "cuts its output between whole characters, counting a dropped half of a surrogate pair as cut",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.all([
            cell(S1, dir, 'console.log("\u{1F30D}" + "a".repeat(29998))'),
            cell(S1, dir, '"x\u{1F30D}" + "a".repeat(29998)'),
          ]),
        );
        const [printed, value] = result;
        // The printed line and its newline are 30001 code units: the emoji's two go.
        expect(printed).toStrictEqual({
          failed: false,
          text: `[2 earlier characters cut]\n${"a".repeat(29998)}\n[ok]`,
        });
        // The value prints with its quotes, 30003 code units: the quote, x and the emoji go.
        expect(value).toStrictEqual({
          failed: false,
          text: `[4 earlier characters cut]\n${"a".repeat(29998)}"\n[ok]`,
        });
        expect(printed?.text).not.toMatch(/\p{Cs}/u);
        expect(value?.text).not.toMatch(/\p{Cs}/u);
      }).pipe(Effect.scoped),
  );

  it.live("after reset: true lists every name the old kernel had, however many", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { result } = yield* withKernel(
        dir,
        [],
        [],
        Effect.andThen(
          cell(S1, dir, 'for (let i = 0; i < 205; i++) globalThis["n" + i] = i'),
          cell(S1, dir, "1", { reset: true }),
        ),
      );
      const names = Array.from({ length: 205 }, (_, i) => `n${i}`).join(", ");
      expect(result).toStrictEqual({
        failed: false,
        text: `[kernel restarted; these names from the previous kernel are gone: ${names}]\n1\n[ok]`,
      });
    }).pipe(Effect.scoped),
  );

  it.live(
    "whose kernel exits fails at once with how it exited while a process the cell started holds the kernel's output open, and within seconds, closing its end of the output, when that process left the kernel's process group",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const exits = (detached: boolean) =>
          `const held = Bun.spawn(["sleep", "30"], { stdout: "inherit", stderr: "inherit", detached: ${detached} });
await Bun.write("${dir}/held", String(held.pid));
process.exit(3)`;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.gen(function* () {
            const from = yield* Clock.currentTimeMillis;
            const exited = yield* cell(S1, dir, exits(false), { timeout: 10 });
            const took = (yield* Clock.currentTimeMillis) - from;
            const fs = yield* FileSystem.FileSystem;
            // The pipes and sockets this process has open, of which earlier kernels' may still close.
            const pipes = Effect.gen(function* () {
              let count = 0;
              for (const fd of yield* Effect.orDie(fs.readDirectory("/dev/fd"))) {
                const info = yield* Effect.option(fs.stat(`/dev/fd/${fd}`));
                if (
                  info._tag === "Some" &&
                  (info.value.type === "FIFO" || info.value.type === "Socket")
                )
                  count += 1;
              }
              return count;
            });
            const before = yield* pipes;
            const left = yield* cell(S2, dir, exits(true), { timeout: 10 });
            const after = yield* pipes;
            process.kill(Number(yield* Effect.orDie(fs.readFileString(`${dir}/held`))));
            return { exited, took, left, before, after };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        const exited = {
          failed: true,
          text: "[the kernel exited with code 3; the next cell starts a new one]",
        };
        expect(result.exited).toStrictEqual(exited);
        expect(result.took).toBeLessThan(1500);
        expect(result.left).toStrictEqual(exited);
        expect(result.after).toBeLessThanOrEqual(result.before);
      }).pipe(Effect.scoped),
  );

  it.live("that throws an error whose message names the cell runner answers the whole error", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { result } = yield* withKernel(
        dir,
        [],
        [],
        cell(S1, dir, 'throw new Error("runInThisContext failed")'),
      );
      expect(result.failed).toBe(true);
      expect(result.text.split("\n")[0]).toBe("Error: runInThisContext failed");
    }).pipe(Effect.scoped),
  );

  it.live(
    "sent after its kernel exited, while a process that left the kernel's group holds the kernel's output open, runs on a new kernel",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const exiting = yield* cell(
              S1,
              dir,
              `const held = Bun.spawn(["sleep", "30"], { stdout: "inherit", stderr: "inherit", detached: true });
await Bun.write("${dir}/held", String(held.pid));
setTimeout(() => process.exit(3), 100);
undefined`,
            );
            yield* Effect.sleep(Duration.millis(400));
            const next = yield* cell(S1, dir, '"ran"');
            process.kill(Number(yield* Effect.orDie(fs.readFileString(`${dir}/held`))));
            return { exiting, next };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result).toStrictEqual({
          exiting: { failed: false, text: "[ok]" },
          next: {
            failed: false,
            text: '[kernel restarted; these names from the previous kernel are gone: held]\n"ran"\n[ok]',
          },
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "keeps no more than the last 30000 characters of what its kernel prints after it ends, which the next cell answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const heap = () => {
          Bun.gc(true);
          return process.memoryUsage().heapUsed;
        };
        const lines = 20;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* cell(S1, dir, "1");
            const before = heap();
            yield* cell(
              S1,
              dir,
              `let printed = 0;
const printing = setInterval(() => {
  console.log("x".repeat(1_000_000));
  if (++printed === ${lines}) {
    clearInterval(printing);
    void Bun.write("${dir}/printed", "");
  }
}, 1);
undefined`,
            );
            while (!(yield* Effect.orDie(fs.exists(`${dir}/printed`))))
              yield* Effect.sleep(Duration.millis(50));
            // The kernel's messages arrive in order, so the call reaches pico/repl after every line.
            const next = yield* Effect.forkChild(
              cell(S1, dir, 'await tools.call("probe_hold", {}); "next"'),
            );
            yield* Deferred.await(probe.holding);
            const grew = heap() - before;
            yield* Deferred.succeed(probe.released, undefined);
            return { grew, next: yield* Fiber.join(next) };
          }).pipe(
            Effect.ensuring(Deferred.succeed(probe.released, undefined)),
            Effect.provide(BunFileSystem.layer),
          ),
        );
        expect(result.grew).toBeLessThan((lines * 1_000_000) / 2);
        const [cutLine = "", ...kept] = result.next.text.split("\n");
        expect(cutLine).toMatch(/^\[\d+ earlier characters cut\]$/u);
        expect(kept.join("\n")).toHaveLength(30000 + "\n[ok]".length);
        expect(result.next.text.endsWith('x\n"next"\n[ok]')).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.live("answers a character written in parts across writes of bytes whole", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { result } = yield* withKernel(
        dir,
        [],
        [],
        cell(
          S1,
          dir,
          `process.stdout.write(Uint8Array.of(0xe2));
process.stdout.write(Uint8Array.of(0x82, 0xac));
process.stderr.write(Uint8Array.of(0xe2, 0x82));
process.stderr.write(Uint8Array.of(0xac, 0x0a));
undefined`,
        ),
      );
      expect(result).toStrictEqual({ failed: false, text: "€€\n[ok]" });
    }).pipe(Effect.scoped),
  );
});
