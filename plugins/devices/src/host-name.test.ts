import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { hostname } from "node:os";
import { tempDir } from "@usepico/kernel/testing";
import { computer } from "../test/computer.ts";
import { boot, pair } from "../test/pico.ts";

// What a pico whose home is this one, in this user directory, tells a device that pairs with it.
const nameAt = (home: string, homedir = "/Users/ada") =>
  Effect.gen(function* () {
    const pico = yield* boot(yield* tempDir, undefined, { home, homedir });
    return (yield* pair(pico, yield* pico.link)).hostName;
  }).pipe(Effect.scoped);

describe("the name a host gives a device that pairs", { timeout: 30_000 }, () => {
  it.live(
    "is the computer's name that scutil answers on macOS, with the home's folder when the home is not ~/.pico-next",
    () =>
      Effect.gen(function* () {
        yield* computer("darwin", 'echo "Harbor"');
        expect(yield* nameAt("/Users/ada/.pico-next")).toBe("Harbor");
        expect(yield* nameAt("/Users/ada/.pico-dev")).toBe("Harbor/pico-dev");
        expect(yield* nameAt("/Users/ada/work/pico")).toBe("Harbor/pico");
        expect(yield* nameAt("/Users/ada/.pico-next/")).toBe("Harbor");
        expect(yield* nameAt("/Users/grace/.pico-next")).toBe("Harbor/pico-next");
      }).pipe(Effect.scoped),
  );

  it.live.each([
    ["fails", "exit 1"],
    ["answers nothing", "exit 0"],
    ["takes longer than 5 seconds", "/bin/sleep 30"],
  ])(
    "is the hostname on macOS when scutil %s",
    ([, script]) =>
      Effect.gen(function* () {
        yield* computer("darwin", script);
        expect(yield* nameAt("/Users/ada/.pico-next")).toBe(hostname());
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is the hostname on macOS when there is no scutil, and on every other platform even with one",
    () =>
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.andThen(computer("darwin", undefined), () =>
            Effect.map(nameAt("/Users/ada/.pico-next"), (name) => expect(name).toBe(hostname())),
          ),
        );
        yield* computer("linux", 'echo "Harbor"');
        expect(yield* nameAt("/home/ada/.pico-next", "/home/ada")).toBe(hostname());
        expect(yield* nameAt("/home/ada/.pico-dev", "/home/ada")).toBe(`${hostname()}/pico-dev`);
      }).pipe(Effect.scoped),
  );
});
