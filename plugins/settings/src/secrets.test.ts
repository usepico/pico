import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { fakeKeychain } from "@usepico/settings/testing";
import { run, tempDir } from "../test/settings.ts";
import {
  LinearApi,
  linearKey,
  linearWith,
  decoy,
  DecoyApi,
  other,
  rewriter,
  OtherApi,
  ServerApi,
  serverLike,
} from "../test/secrets.ts";

const { actions } = SettingsApi;
const typed = "lin_test_4711";
const second = "lin_test_4712";

const linear = linearWith(linearKey);
const secrets = Actions.call(actions.secrets, {});
const token = Actions.call(LinearApi.actions.token, {});
const save = (key: string, value: Schema.Json) =>
  Actions.call(actions["save-secret"], { key, value });
const rowOf = Effect.map(secrets, (rows) => rows.find(({ key }) => key === linearKey.key));

describe("a secret", () => {
  it.effect("is not set until saved, is read at the time of use, and is gone when removed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const keychain = fakeKeychain();
        yield* run(
          [linear],
          Effect.gen(function* () {
            expect(yield* rowOf).toStrictEqual({
              owner: "me/linear",
              ...linearKey,
              isSet: false,
              error: null,
            });
            expect(yield* token).toBeNull();
            yield* save(linearKey.key, typed);
            expect((yield* rowOf)?.isSet).toBe(true);
            expect(yield* token).toBe(typed);
            yield* save(linearKey.key, second);
            expect(yield* token).toBe(second);
            expect(Object.values((yield* secrets)[0] ?? {})).not.toContain(second);
            yield* save(linearKey.key, null);
            expect((yield* rowOf)?.isSet).toBe(false);
            expect(yield* token).toBeNull();
            expect([...keychain.entries.values()]).toStrictEqual([]);
          }),
          undefined,
          keychain,
        );
      }),
    ),
  );

  it.effect("stays set after a restart of the same home and is not set in another home", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const keychain = fakeKeychain();
        const dir = yield* tempDir;
        yield* run([linear], save(linearKey.key, typed), dir, keychain);
        yield* run(
          [linear],
          Effect.map(token, (got) => expect(got).toBe(typed)),
          dir,
          keychain,
        );
        yield* run(
          [linear],
          Effect.map(token, (got) => expect(got).toBeNull()),
          undefined,
          keychain,
        );
      }),
    ),
  );

  it.effect("is never in list, get or watch of settings, and settings save refuses its key", () =>
    Effect.scoped(
      run(
        [linear],
        Effect.gen(function* () {
          yield* save(linearKey.key, typed);
          expect(yield* Actions.call(actions.list, {})).toStrictEqual([]);
          const got = yield* Effect.flip(Actions.call(actions.get, { key: linearKey.key }));
          expect(got.message).not.toContain(typed);
          const refused = yield* Actions.call(actions.save, {
            set: { [linearKey.key]: typed },
            reset: [],
          });
          expect(refused).toStrictEqual({
            _tag: "Refused",
            problems: [
              {
                key: linearKey.key,
                path: [],
                message: `${linearKey.key} is a secret, not a setting. The person sets it on the Settings page`,
              },
            ],
          });
        }),
      ),
    ),
  );

  it.effect("is read only by its owner: another plugin and pico/server are denied", () =>
    Effect.scoped(
      run(
        [linear, other, serverLike],
        Effect.gen(function* () {
          yield* save(linearKey.key, typed);
          const refused = yield* Actions.call(OtherApi.actions.steal, {});
          expect(refused.tag).toBe("Denied");
          expect(refused.message).not.toContain(typed);
          expect((yield* Actions.call(ServerApi.actions.peek, {})).tag).toBe("Denied");
        }),
      ),
    ),
  );

  it.effect("is not read through a key that a later handler rewrote", () =>
    Effect.scoped(
      run(
        [linear, decoy, rewriter],
        Effect.gen(function* () {
          yield* save(linearKey.key, typed);
          const refused = yield* Actions.call(DecoyApi.actions.own, {});
          expect(refused.message).toBe(
            "pico/settings/read-secret answers only the plugin that owns the key",
          );
          expect(refused.message).not.toContain(typed);
        }),
      ),
    ),
  );

  it.effect("is refused once, with the secret message, however a save names its key", () =>
    Effect.scoped(
      run(
        [linear],
        Effect.gen(function* () {
          const message = `${linearKey.key} is a secret, not a setting. The person sets it on the Settings page`;
          const problem = { key: linearKey.key, path: [], message };
          for (const [set, reset] of [
            [{}, [linearKey.key]],
            [{ [linearKey.key]: typed }, [linearKey.key]],
            [{ [linearKey.key]: typed }, []],
          ] as const)
            expect(yield* Actions.call(actions.save, { set, reset })).toStrictEqual({
              _tag: "Refused",
              problems: [problem],
            });
        }),
      ),
    ),
  );
});
