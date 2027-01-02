import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { localRelay, picoBehind } from "@usepico/ui-page/testing/relay";
import {
  deviceStore,
  isConnected,
  isDisconnected,
  launched,
  pairedWith,
  whichPico,
} from "../../../test/launched.ts";
import { phoneShell } from "../../../test/shell.ts";

type Pico = Effect.Success<ReturnType<typeof picoBehind>>;

const unpaired = {
  _tag: "Disconnected",
  reason: "pico no longer accepts this phone: pair it again",
};

const tokenIn = (saved: string | undefined): unknown => JSON.parse(saved ?? "{}").token;

const revokeAll = (pico: Pico) =>
  Effect.flatMap(pico.devices, (devices) => Effect.forEach(devices, ({ id }) => pico.revoke(id)));

describe("the phone app and the pico it is paired with", () => {
  it.effect(
    "connects to that pico each time it starts, and again by itself after the pico restarts",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const phone = yield* phoneShell();
        yield* pairedWith(phone, pico);
        expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["test phone"]);
        const store = yield* deviceStore;
        yield* Effect.scoped(
          Effect.flatMap(launched(phone.shell, store), (app) => app.until(isConnected)),
        );
        const app = yield* launched(phone.shell, store);
        yield* app.until(isConnected);
        yield* pico.stop;
        yield* app.until(isDisconnected);
        yield* pico.start;
        yield* app.until(isConnected);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the pico unpaired it, forgets the token but not which pico it was, and dials the relay no more, now or after a restart",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const phone = yield* phoneShell();
        yield* pairedWith(phone, pico);
        const token = tokenIn(phone.keychain.saved);
        const store = yield* deviceStore;
        const tabs = [{ id: "page-1", tab: { feature: "acme/todo/list", props: {} } }];
        yield* Effect.gen(function* () {
          const app = yield* launched(phone.shell, store);
          app.stack.save(tabs);
          yield* app.until(isConnected);
          yield* revokeAll(pico);
          const { size } = relay.dialed;
          expect(
            yield* app.until((state) => isDisconnected(state) && state.reason === unpaired.reason),
          ).toStrictEqual(unpaired);
          // The one dial that was refused.
          expect(relay.dialed.size).toBe(size + 1);
          for (let second = 0; second < 5; second++) yield* app.until(isDisconnected);
          expect(relay.dialed.size).toBe(size + 1);
        }).pipe(Effect.scoped);
        expect(phone.keychain.saved).not.toContain(token);

        const { size } = relay.dialed;
        const app = yield* launched(phone.shell, store);
        expect((yield* app.which.now)._tag).toBe("Unpaired");
        expect(yield* app.until(isDisconnected)).toStrictEqual(unpaired);
        expect((yield* app.stack.load).pages).toStrictEqual(tabs);
        expect(relay.dialed.size).toBe(size);
      }).pipe(Effect.scoped),
  );

  it.effect("is unpaired at its next start when that happened while the app was closed", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const phone = yield* phoneShell();
      yield* pairedWith(phone, pico);
      yield* revokeAll(pico);
      const app = yield* launched(phone.shell, yield* deviceStore);
      expect(yield* app.until(isDisconnected)).toStrictEqual(unpaired);
    }).pipe(Effect.scoped),
  );

  it.effect("forgets the token at its next start when the keychain did not take that before", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const phone = yield* phoneShell();
      yield* pairedWith(phone, pico);
      const token = tokenIn(phone.keychain.saved);
      const store = yield* deviceStore;
      yield* Effect.gen(function* () {
        const app = yield* launched(phone.shell, store);
        yield* app.until(isConnected);
        phone.keychain.broken = "the keychain is locked";
        yield* revokeAll(pico);
        yield* app.until((state) => isDisconnected(state) && state.reason === unpaired.reason);
      }).pipe(Effect.scoped);
      expect(phone.keychain.saved).toContain(token);
      phone.keychain.broken = undefined;
      const { size } = relay.dialed;
      const app = yield* launched(phone.shell, store);
      expect(yield* app.until(isDisconnected)).toStrictEqual(unpaired);
      expect(phone.keychain.saved).not.toContain(token);
      expect(relay.dialed.size).toBe(size + 1);
    }).pipe(Effect.scoped),
  );
});

describe("the pairing the phone reads for its host", () => {
  it.effect(
    "is told apart from none when it cannot be read or is damaged, without a word of what it holds",
    () =>
      Effect.gen(function* () {
        const phone = yield* phoneShell();
        const pico = Effect.flatMap(whichPico(phone.shell), ({ now }) => now);
        expect(yield* pico).toStrictEqual({ _tag: "None" });
        phone.keychain.saved = '{"_tag":"Paired","token":"a secret"}';
        expect(yield* pico).toStrictEqual({ _tag: "Unreadable", problem: "it is damaged" });
        phone.keychain.broken = "the keychain is locked";
        expect(yield* pico).toStrictEqual({
          _tag: "Unreadable",
          problem: "the keychain is locked",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("is left alone while a home file says which pico the app runs on", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const paired = yield* phoneShell();
      yield* pairedWith(paired, pico);
      const file =
        '{"serverDir":"/home/data/@usepico/server","serverJson":{"_tag":"Failed","code":"ENOENT"}}';
      const phone = { ...paired.shell, readHomeFile: Effect.succeed(file) };
      const app = yield* launched(phone, yield* deviceStore);
      const { saved } = paired.keychain;
      expect(yield* app.until(isDisconnected)).toStrictEqual({
        _tag: "Disconnected",
        reason: "pico/server is not running: /home/data/@usepico/server/server.json does not exist",
      });
      yield* app.which.unpaired;
      expect(paired.keychain.saved).toBe(saved);
    }).pipe(Effect.scoped),
  );
});
