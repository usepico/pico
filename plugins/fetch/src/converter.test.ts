import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

const program = Bun.fileURLToPath(new URL("converter/main.ts", import.meta.url));

describe("a converter", { timeout: 30_000 }, () => {
  it.effect("ends when pico has died, though the page it converts takes minutes", () =>
    Effect.gen(function* () {
      const pico = Bun.spawnSync(["true"]).pid;
      const page = `http://x/\n<html><body>${"<div>".repeat(100_000)}`;
      const converter = Bun.spawn([process.execPath, program, "html", String(pico)], {
        stdin: new TextEncoder().encode(page),
        stdout: "ignore",
        stderr: "inherit",
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => converter.kill("SIGKILL")));
      yield* Effect.promise(() => converter.exited);
      expect(converter.signalCode).toBe("SIGKILL");
    }).pipe(Effect.scoped),
  );

  it.effect("stops indenting JSON at 50 MB, and gives none of it", () =>
    Effect.gen(function* () {
      const json = `http://x/\n${"[".repeat(2000)}${"1,".repeat(20_000)}1${"]".repeat(2000)}`;
      const args = [process.execPath, program, "json", String(process.pid)];
      const converter = Bun.spawn(args, { stdin: new TextEncoder().encode(json), stderr: "pipe" });
      const [output, error] = yield* Effect.promise(() =>
        Promise.all([converter.stdout.text(), converter.stderr.text(), converter.exited]),
      );
      expect([output.length, error, converter.exitCode]).toStrictEqual([
        0,
        "the result is over 50 MB",
        1,
      ]);
    }),
  );
});
