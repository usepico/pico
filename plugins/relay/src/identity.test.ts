import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { chmod, filesIn, makeDirectory, modeOf, removeFile, writeFile } from "../test/files.ts";
import { boot, pair, paired, rejection, resume } from "../test/pico.ts";

const key = (letter: string) => letter.repeat(43);

const off = (message: string) => ({ _tag: "Off", reason: { _tag: "SetupFailed", message } });

const damaged = (file: string) =>
  `${file} is damaged; restore it, or delete it to start over with a new key, which unpairs every phone`;

describe("pico/relay's identity.json", { timeout: 20_000 }, () => {
  it.effect(
    "is made for its owner only, with nothing beside it, and is the same after a restart",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* makeDirectory(`${root}/relay`);
        yield* writeFile(`${root}/relay/identity.json.new`, "half a fi");
        const pico = yield* boot(root, undefined);
        expect(yield* modeOf(`${root}/relay/identity.json`)).toBe(0o600);
        const first = yield* filesIn(`${root}/relay`);
        expect(Object.keys(first)).not.toContain("identity.json.new");
        yield* pico.stop;
        yield* boot(root, undefined);
        expect((yield* filesIn(`${root}/relay`))["identity.json"]).toBe(first["identity.json"]);
      }).pipe(Effect.scoped),
  );

  it.effect("is made anew when it is gone, which unpairs every phone", () =>
    Effect.gen(function* () {
      const { pico, proxy, root } = yield* paired;
      const { credential } = yield* pair(yield* pico.link);
      yield* pico.stop;
      yield* removeFile(`${root}/relay/identity.json`);
      const again = yield* boot(root, proxy.url);
      expect(yield* again.devices).toStrictEqual([]);
      const link = yield* again.link;
      expect(yield* rejection(resume(link, credential))).toBe("revoked");
      yield* pair(link);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["empty", ""],
    ["cut short", `{"publicKey":"${key("A")}","secretKey":"${key("A")}`],
    ["without a route secret", `{"publicKey":"${key("A")}","secretKey":"${key("A")}"}`],
    [
      "with a short key",
      `{"publicKey":"${key("A")}","secretKey":"${key("A").slice(1)}","routeSecret":"${key("A")}"}`,
    ],
  ] as const)(
    "keeps pico/relay off when it is %s, names the file, quotes none of it and leaves it",
    ([, text]) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const file = `${root}/relay/identity.json`;
        yield* makeDirectory(`${root}/relay`);
        yield* writeFile(file, text);
        expect((yield* boot(root, undefined)).status).toStrictEqual(off(damaged(file)));
        expect(yield* filesIn(`${root}/relay`)).toStrictEqual({ "identity.json": text });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps pico/relay off when it cannot be read, and leaves it", () =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      const file = `${root}/relay/identity.json`;
      const pico = yield* boot(root, undefined);
      yield* pico.stop;
      const before = yield* filesIn(`${root}/relay`);
      yield* chmod(file, 0);
      expect((yield* boot(root, undefined)).status).toStrictEqual(
        off(`cannot read ${file}: PermissionDenied`),
      );
      yield* chmod(file, 0o600);
      expect((yield* filesIn(`${root}/relay`))["identity.json"]).toBe(before["identity.json"]);
    }).pipe(Effect.scoped),
  );
});
