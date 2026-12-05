import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

// Bun's bundler follows the imports that load at run time and drops type-only ones.
const loadedModules = Effect.gen(function* () {
  const path = yield* Path.Path;
  const built = yield* Effect.promise(() =>
    Bun.build({
      entrypoints: [path.join(import.meta.dirname, "main.ts")],
      target: "bun",
      metafile: true,
      external: ["effect", "effect/*", "@effect/*"],
    }),
  );
  const repo = path.resolve(import.meta.dirname, "../../..");
  return Object.keys(built.metafile?.inputs ?? {}).map((input) =>
    path.relative(repo, path.resolve(input)),
  );
}).pipe(Effect.provide(BunPath.layer));

describe("pico-agent's module graph", () => {
  it.effect("loads @pico/host/api and @pico/protocol, and no module of @pico/core", () =>
    Effect.gen(function* () {
      const modules = yield* loadedModules;
      expect(modules).toContain("packages/host/src/api/index.ts");
      expect(modules).toContain("packages/protocol/src/connect.ts");
      expect(modules.filter((module) => module.startsWith("packages/core/"))).toStrictEqual([]);
    }),
  );
});
