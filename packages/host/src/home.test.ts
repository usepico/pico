import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Host from "@pico/host";

const homeWith = (env: Readonly<Record<string, string>>) =>
  Effect.provide(Host.defaultHome, [
    ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
    BunPath.layer,
  ]);

describe("Host.defaultHome", () => {
  it.effect(
    "is a non-empty PICO_HOME resolved against the working directory, else ~/.pico-next",
    () =>
      Effect.gen(function* () {
        expect(yield* homeWith({ PICO_HOME: "/srv/pico", HOME: "/home/ada" })).toBe("/srv/pico");
        expect(yield* homeWith({ PICO_HOME: "rel/home", HOME: "/home/ada" })).toBe(
          `${process.cwd()}/rel/home`,
        );
        expect(yield* homeWith({ PICO_HOME: "", HOME: "/home/ada" })).toBe("/home/ada/.pico-next");
        expect(yield* homeWith({ HOME: "/home/ada" })).toBe("/home/ada/.pico-next");
      }),
  );
});

describe("Host.dataDir", () => {
  it("is data/<package> under the home", () => {
    expect(Host.dataDir("/home/ada/.pico-next", "@pico/plugin-server")).toBe(
      "/home/ada/.pico-next/data/@pico/plugin-server",
    );
  });
});
