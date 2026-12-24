import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

const program = Bun.fileURLToPath(new URL("index.ts", import.meta.url));

describe("a converter", { timeout: 30_000 }, () => {
  it.effect("ends when pico has died, though the page it converts takes minutes", () =>
    Effect.gen(function* () {
      const pico = Bun.spawnSync(["true"]).pid;
      const page = `<html><body>${"<div>".repeat(100_000)}`;
      const converter = Bun.spawn([process.execPath, program, "html", "http://x/", String(pico)], {
        stdin: new TextEncoder().encode(page),
        stdout: "ignore",
        stderr: "inherit",
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => converter.kill("SIGKILL")));
      yield* Effect.promise(() => converter.exited);
      expect(converter.signalCode).toBe("SIGKILL");
    }).pipe(Effect.scoped),
  );
});
