import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { resolveHome } from "@pico/protocol";

const homeFor = (given: Option.Option<string>, env: Record<string, string>) =>
  resolveHome(given).pipe(
    Effect.provide(
      Layer.merge(ConfigProvider.layer(ConfigProvider.fromEnv({ env })), BunPath.layer),
    ),
  );

describe("resolveHome", () => {
  it.effect("is the given directory, else PICO_HOME, else ~/.pico-next, each made absolute", () =>
    Effect.gen(function* () {
      const env = { HOME: "/home/ada", PICO_HOME: "/srv/pico" };
      expect(yield* homeFor(Option.some("/tmp/given"), env)).toBe("/tmp/given");
      expect(yield* homeFor(Option.some("given"), env)).toBe(`${process.cwd()}/given`);
      expect(yield* homeFor(Option.none(), env)).toBe("/srv/pico");
      expect(yield* homeFor(Option.none(), { HOME: "/home/ada", PICO_HOME: "srv" })).toBe(
        `${process.cwd()}/srv`,
      );
      expect(yield* homeFor(Option.none(), { HOME: "/home/ada" })).toBe("/home/ada/.pico-next");
    }),
  );
});
