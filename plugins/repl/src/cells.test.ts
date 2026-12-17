import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { cell, S1, S2, tempDir, withKernel } from "../test/repl.ts";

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
});
