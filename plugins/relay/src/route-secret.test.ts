import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { OfferLink } from "@usepico/devices/api";
import { chmod, filesIn, makeDirectory, modeOf, removeFile, writeFile } from "../test/files.ts";
import { boot, paired, pair } from "../test/pico.ts";

const key = (letter: string) => letter.repeat(43);

const off = (message: string) => ({ _tag: "Off", reason: { _tag: "SetupFailed", message } });

const damaged = (file: string) =>
  `${file} is damaged; restore it, or delete it to start over with a new server id, which paired devices do not know until they pair again`;

const serverIdOf = (link: string) =>
  Effect.map(Schema.decodeEffect(OfferLink)(link), ({ routes }) => routes[0].serverId);

describe("pico/relay's route-secret.json", { timeout: 20_000 }, () => {
  it.effect(
    "is made for its owner only, with nothing beside it, and is the same after a restart, so the server id is",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* makeDirectory(`${root}/relay`);
        yield* writeFile(`${root}/relay/route-secret.json.new`, "half a fi");
        const pico = yield* boot(root, "ws://127.0.0.1:9");
        expect(yield* modeOf(`${root}/relay/route-secret.json`)).toBe(0o600);
        const first = yield* filesIn(`${root}/relay`);
        expect(Object.keys(first)).toStrictEqual(["route-secret.json"]);
        const id = yield* serverIdOf(yield* pico.link);
        yield* pico.stop;
        const again = yield* boot(root, "ws://127.0.0.1:9");
        expect((yield* filesIn(`${root}/relay`))["route-secret.json"]).toBe(
          first["route-secret.json"],
        );
        expect(yield* serverIdOf(yield* again.link)).toBe(id);
      }).pipe(Effect.scoped),
  );

  it.effect("is made anew when it is gone, which gives a new server id", () =>
    Effect.gen(function* () {
      const { pico, proxy, root } = yield* paired;
      const before = yield* serverIdOf(yield* pico.link);
      yield* pico.stop;
      yield* removeFile(`${root}/relay/route-secret.json`);
      const again = yield* boot(root, proxy.url);
      const link = yield* again.link;
      expect(yield* serverIdOf(link)).not.toBe(before);
      expect(yield* pair(link).pipe(Effect.scoped, Effect.as("paired"))).toBe("paired");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["empty", ""],
    ["cut short", `{"routeSecret":"${key("A")}`],
    ["without the secret", "{}"],
    ["with a short secret", `{"routeSecret":"${key("A").slice(1)}"}`],
  ] as const)(
    "keeps pico/relay off when it is %s, names the file, quotes none of it and leaves it",
    ([, text]) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const file = `${root}/relay/route-secret.json`;
        yield* makeDirectory(`${root}/relay`);
        yield* writeFile(file, text);
        expect((yield* boot(root, undefined)).status).toStrictEqual(off(damaged(file)));
        expect(yield* filesIn(`${root}/relay`)).toStrictEqual({ "route-secret.json": text });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps pico/relay off when it cannot be read, and leaves it", () =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      const file = `${root}/relay/route-secret.json`;
      const pico = yield* boot(root, undefined);
      yield* pico.stop;
      const before = yield* filesIn(`${root}/relay`);
      yield* chmod(file, 0);
      expect((yield* boot(root, undefined)).status).toStrictEqual(
        off(`cannot read ${file}: PermissionDenied`),
      );
      yield* chmod(file, 0o600);
      expect((yield* filesIn(`${root}/relay`))["route-secret.json"]).toBe(
        before["route-secret.json"],
      );
    }).pipe(Effect.scoped),
  );
});
