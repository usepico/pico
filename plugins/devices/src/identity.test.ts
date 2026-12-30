import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { chmod, filesIn, makeDirectory, modeOf, removeFile, writeFile } from "../test/files.ts";
import { boot, booted, pair, rejection, resume } from "../test/pico.ts";

const key = (letter: string) => letter.repeat(43);

const off = (message: string) => ({ _tag: "Off", reason: { _tag: "SetupFailed", message } });

const damaged = (file: string) =>
  `${file} is damaged; restore it, or delete it to start over with a new key, which unpairs every device`;

describe("pico/devices's identity.json", { timeout: 20_000 }, () => {
  it.effect(
    "is made for its owner only, with nothing beside it, and is the same after a restart",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* makeDirectory(`${root}/devices`);
        yield* writeFile(`${root}/devices/identity.json.new`, "half a fi");
        const pico = yield* boot(root);
        expect(yield* modeOf(`${root}/devices/identity.json`)).toBe(0o600);
        const first = yield* filesIn(`${root}/devices`);
        expect(Object.keys(first)).not.toContain("identity.json.new");
        yield* pico.stop;
        yield* boot(root);
        expect((yield* filesIn(`${root}/devices`))["identity.json"]).toBe(first["identity.json"]);
      }).pipe(Effect.scoped),
  );

  it.effect("is made anew when it is gone, which unpairs every device", () =>
    Effect.gen(function* () {
      const { pico, root } = yield* booted;
      const { credential } = yield* pair(pico, yield* pico.link);
      yield* pico.stop;
      yield* removeFile(`${root}/devices/identity.json`);
      const again = yield* boot(root);
      expect(yield* again.devices).toStrictEqual([]);
      const link = yield* again.link;
      expect(yield* rejection(resume(again, link, credential))).toBe("revoked");
      yield* pair(again, link);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["empty", ""],
    ["cut short", `{"publicKey":"${key("A")}","secretKey":"${key("A")}`],
    ["without a secret key", `{"publicKey":"${key("A")}"}`],

    ["with a short key", `{"publicKey":"${key("A")}","secretKey":"${key("A").slice(1)}"}`],
  ] as const)(
    "keeps pico/devices off when it is %s, names the file, quotes none of it and leaves it",
    ([, text]) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const file = `${root}/devices/identity.json`;
        yield* makeDirectory(`${root}/devices`);
        yield* writeFile(file, text);
        expect((yield* boot(root)).status).toStrictEqual(off(damaged(file)));
        expect(yield* filesIn(`${root}/devices`)).toStrictEqual({ "identity.json": text });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps pico/devices off when it cannot be read, and leaves it", () =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      const file = `${root}/devices/identity.json`;
      const pico = yield* boot(root);
      yield* pico.stop;
      const before = yield* filesIn(`${root}/devices`);
      yield* chmod(file, 0);
      expect((yield* boot(root)).status).toStrictEqual(
        off(`cannot read ${file}: PermissionDenied`),
      );
      yield* chmod(file, 0o600);
      expect((yield* filesIn(`${root}/devices`))["identity.json"]).toBe(before["identity.json"]);
    }).pipe(Effect.scoped),
  );
});
