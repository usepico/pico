import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { untilSleeping } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { Secret, Setting, SettingsApi } from "@usepico/settings/api";
import { fakeKeychain } from "@usepico/settings/testing";
import { declare, owner, run, tempDir, until } from "../test/settings.ts";
import {
  failureOf,
  filesIn,
  writeText,
  LinearApi,
  linearKey,
  linearWith,
} from "../test/secrets.ts";

const { actions } = SettingsApi;
const typed = "lin_test_4711";
const linear = linearWith(linearKey);
const secrets = Actions.call(actions.secrets, {});
const token = Actions.call(LinearApi.actions.token, {});
const save = (value: unknown) =>
  Actions.call(actions["save-secret"], { key: linearKey.key, value: value as string });
const settingsList = Actions.call(actions.list, {});

describe("a secret that cannot be saved or read", () => {
  it.effect("refuses an empty value, a value that is not text and a key nobody declared", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const keychain = fakeKeychain();
        yield* run(
          [linear],
          Effect.gen(function* () {
            expect((yield* failureOf(save(""))).message).toBe(
              "value is empty; to remove the secret, give null",
            );
            const wrong = yield* failureOf(save({ nested: typed }));
            expect(wrong.message).toBe("value must be text, or null to remove the secret");
            expect(wrong.message).not.toContain(typed);
            expect(
              (yield* failureOf(
                Actions.call(actions["save-secret"], { key: "me/linear/nope", value: typed }),
              )).message,
            ).toBe("me/linear/nope is not a known secret");
            expect(keychain.calls).toStrictEqual([]);
          }),
          undefined,
          keychain,
        );
      }),
    ),
  );

  it.effect(
    "keeps the earlier state and does not echo the value when the keychain refuses a save",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const keychain = fakeKeychain();
          yield* run(
            [linear],
            Effect.gen(function* () {
              yield* save("lin_test_old");
              keychain.failWith = "denied by the OS";
              const failed = yield* failureOf(save(typed));
              expect(failed.message).toBe("the keychain refused the change: denied by the OS …");
              keychain.failWith = undefined;
              expect(yield* token).toBe("lin_test_old");
            }),
            undefined,
            keychain,
          );
        }),
      ),
  );

  it.effect(
    "shows an error on its row, not not-set, while the rest of settings work, and fails Secret.get",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const keychain = fakeKeychain();
          keychain.failWith = "no secret service";
          const notes = owner(
            "acme/notes",
            declare({
              key: "acme/notes/days",
              title: "Days",
              description: "How long.",
              schema: Schema.Int,
              default: 90,
            }),
          );
          yield* run(
            [linear, notes],
            Effect.gen(function* () {
              expect(yield* secrets).toStrictEqual([
                {
                  owner: "me/linear",
                  ...linearKey,
                  isSet: null,
                  error: "the keychain could not be read: no secret service",
                },
              ]);
              expect((yield* settingsList).map(({ key }) => key)).toStrictEqual([
                "acme/notes/days",
              ]);
              expect((yield* failureOf(token)).message).toContain("no secret service");
            }),
            undefined,
            keychain,
          );
        }),
      ),
  );

  it.effect(
    "leaves a damaged id file as it is, shows an error on the row and keeps settings working",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const file = `${dir}/settings/keychain-id`;
          yield* writeText(file, "not an id");
          const keychain = fakeKeychain();
          yield* run(
            [linear],
            Effect.gen(function* () {
              const [row] = yield* secrets;
              expect(row?.isSet).toBeNull();
              expect(row?.error).toBe(
                `${file} is damaged; restore it, or delete it to start over, which makes every secret of this home read as not set`,
              );
              expect(yield* settingsList).toStrictEqual([]);
            }),
            dir,
            keychain,
          );
          expect((yield* filesIn(`${dir}/settings`))["keychain-id"]).toBe("not an id");
        }),
      ),
  );

  it.effect("does not touch the keychain or make an id while no plugin declares a secret", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const keychain = fakeKeychain();
        yield* run([], secrets, dir, keychain);
        expect(keychain.calls).toStrictEqual([]);
        expect(Object.keys(yield* filesIn(`${dir}/settings`))).not.toContain("keychain-id");
      }),
    ),
  );

  it.effect("is made once with an id file for its owner only", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const keychain = fakeKeychain();
        yield* run([linear], secrets, dir, keychain);
        const first = (yield* filesIn(`${dir}/settings`))["keychain-id"];
        expect(first).toMatch(/^[0-9a-f]{32}$/);
        yield* run([linear], secrets, dir, keychain);
        expect((yield* filesIn(`${dir}/settings`))["keychain-id"]).toBe(first);
        expect(Object.keys(yield* filesIn(`${dir}/settings`))).not.toContain("keychain-id.new");
      }),
    ),
  );

  it.effect(
    "answers a read the keychain holds with an error after 10 seconds, and asks it only once",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const keychain = fakeKeychain();
          const release = Promise.withResolvers<void>();
          keychain.hold = release.promise;
          yield* run(
            [linear],
            Effect.gen(function* () {
              const first = yield* Effect.forkChild(secrets);
              const again = yield* Effect.forkChild(secrets);
              yield* untilSleeping(10_000);
              yield* TestClock.adjust("10 seconds");
              for (const fiber of [first, again]) {
                const [row] = yield* Fiber.join(fiber);
                expect(row).toMatchObject({
                  isSet: null,
                  error: "the keychain did not answer in 10 seconds",
                });
              }
              release.resolve();
              for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
              expect(keychain.calls).toStrictEqual(["get me/linear/token"]);
            }),
            undefined,
            keychain,
          );
        }),
      ),
  );

  it.effect("says a timed-out save may still land, and keeps saves of one key in order", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const keychain = fakeKeychain();
        const release = Promise.withResolvers<void>();
        keychain.hold = release.promise;
        yield* run(
          [linear],
          Effect.gen(function* () {
            keychain.slowSet = true;
            const slow = yield* Effect.forkChild(failureOf(save("first")));
            const next = yield* Effect.forkChild(failureOf(save(null)));
            yield* untilSleeping(10_000);
            yield* TestClock.adjust("10 seconds");
            expect((yield* Fiber.join(slow)).message).toBe(
              "the keychain did not answer in 10 seconds, and the change may still be saved",
            );
            yield* Fiber.join(next);
            keychain.hold = undefined;
            release.resolve();
            yield* until(
              Effect.sync(() => keychain.calls.length),
              (count) => count === 2,
            );
            for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
            expect(keychain.calls).toStrictEqual(["set me/linear/token", "delete me/linear/token"]);
            expect([...keychain.entries.values()]).toStrictEqual([]);
          }),
          undefined,
          keychain,
        );
      }),
    ),
  );

  it.effect("leaves out a setting whose key is also a secret, and keeps the secret", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const key = "acme/notes/key";
        const clash = {
          start: Effect.andThen(
            Setting.define({
              key,
              title: "Key",
              description: "A key.",
              schema: Schema.String,
              default: "",
            }),
            Secret.define({ key, title: "Key", description: "A key." }),
          ),
          current: Effect.succeed([key, null] as const),
        };
        yield* run(
          [owner("acme/notes", clash)],
          Effect.gen(function* () {
            expect(yield* settingsList).toStrictEqual([]);
            expect((yield* secrets).map((row) => row.key)).toStrictEqual([key]);
            const refused = yield* Actions.call(actions.save, { set: { [key]: typed }, reset: [] });
            expect(refused._tag).toBe("Refused");
          }),
        );
      }),
    ),
  );
});
