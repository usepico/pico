import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, startUnattached } from "../test/electron.ts";
import { exited, savedHosts, shownHomes, windowCount } from "../test/hosts.ts";
import { promise } from "../test/layout-window.ts";

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "3 minutes" })(
  "the app started a second time",
  (it) => {
    it.effect(
      "hands its home to the running app, which shows it, and leaves one window and a whole hosts.json, also for two starts at once",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const [a, b, c] = [yield* tempDir, yield* tempDir, yield* tempDir];
          const env = envWith(yield* tempDir);
          const window = yield* openApp(dir, { userData, args: ["--home", a], env });
          yield* promise(async () => {
            await expect.poll(() => shownHomes(window)).toEqual([a]);
          });
          const seconds = [b, c].map((home) =>
            startUnattached(dir, { userData, args: ["--home", home], env }),
          );
          const children = yield* Effect.all(seconds);
          expect(yield* Effect.all(children.map(exited))).toStrictEqual([0, 0]);
          yield* promise(async () => {
            await expect.poll(() => savedHosts(userData).homes.length).toBe(3);
          });
          const saved = savedHosts(userData);
          expect(new Set(saved.homes)).toStrictEqual(new Set([a, b, c]));
          expect(saved.homes[0]).toBe(a);
          expect([b, c]).toContain(saved.current);
          yield* promise(async () => {
            await expect.poll(async () => (await shownHomes(window)).length).toBe(1);
            expect(await shownHomes(window)).toStrictEqual([saved.current]);
          });
          expect(yield* promise(() => windowCount(window))).toBe(1);
        }),
    );
  },
);
