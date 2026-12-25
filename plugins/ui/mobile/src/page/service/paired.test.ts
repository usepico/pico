import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { localRelay, picoBehind } from "@usepico/ui-page/testing/relay";
import {
  deviceStore,
  isConnected,
  isDisconnected,
  launched,
  turn,
  whichPico,
} from "../../../test/launched.ts";
import { phoneShell } from "../../../test/shell.ts";

type Phone = Effect.Success<ReturnType<typeof phoneShell>>;
type Pico = Effect.Success<ReturnType<typeof picoBehind>>;

// Pairs the phone with the pico and ends once the page is told to start again.
const pairedWith = (phone: Phone, pico: Pico) =>
  Effect.gen(function* () {
    const { pair } = yield* whichPico(phone.shell);
    yield* Effect.forkScoped(pair(yield* pico.offer, "test phone"));
    yield* phone.reloaded;
  }).pipe(Effect.scoped);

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
        const tabs = [{ feature: "acme/todo/list", props: {} }];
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
        expect(yield* app.stack.load).toStrictEqual(tabs);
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

  it.effect("keeps the pages of two picos apart", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const [a, b] = [yield* picoBehind(relay.url), yield* picoBehind(relay.url)];
      const phone = yield* phoneShell();
      const store = yield* deviceStore;
      yield* pairedWith(phone, a);
      yield* Effect.gen(function* () {
        const { stack } = yield* launched(phone.shell, store);
        stack.save([{ feature: "acme/todo/list", props: {} }]);
        yield* stack.load.pipe(
          Effect.tap(() => turn),
          Effect.repeat({ until: (held) => held.length > 0, times: 1_000 }),
        );
      }).pipe(Effect.scoped);
      yield* pairedWith(phone, b);
      const app = yield* launched(phone.shell, store);
      expect(yield* app.stack.load).toStrictEqual([]);
      yield* app.until(isConnected);
      expect((yield* b.devices).map(({ name }) => name)).toStrictEqual(["test phone"]);
    }).pipe(Effect.scoped),
  );
});

describe("the pairing the phone saves", () => {
  it.effect(
    "stays the old one until a new pairing has succeeded, also when the old pico unpairs the phone just then",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const [a, b] = [yield* picoBehind(relay.url), yield* picoBehind(relay.url)];
        const phone = yield* phoneShell();
        yield* pairedWith(phone, a);
        const { saved } = phone.keychain;
        const which = yield* whichPico(phone.shell);
        const used = yield* b.offer;
        yield* pairedWith(yield* phoneShell(), { ...b, offer: Effect.succeed(used) });
        expect(yield* Effect.flip(which.pair(used, "test phone"))).toStrictEqual({
          _tag: "NotPaired",
          failure: "refused",
        });
        expect(phone.keychain.saved).toBe(saved);

        yield* Effect.forkScoped(which.pair(yield* b.offer, "test phone"));
        yield* phone.reloaded;
        const next = phone.keychain.saved;
        expect(next).not.toBe(saved);
        yield* which.unpaired;
        expect(phone.keychain.saved).toBe(next);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "can be saved again without a new link when the keychain did not take it, and the old one stays until then",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const phone = yield* phoneShell();
        const which = yield* whichPico(phone.shell);
        phone.keychain.broken = "the keychain is locked";
        const notSaved = { _tag: "NotSaved", problem: "the keychain is locked" };
        expect(yield* Effect.flip(which.pair(yield* pico.offer, "test phone"))).toStrictEqual(
          notSaved,
        );
        expect(yield* Effect.flip(which.save)).toStrictEqual(notSaved);
        expect(phone.keychain.saved).toBeUndefined();
        phone.keychain.broken = undefined;
        const saving = yield* Effect.forkScoped(which.save);
        yield* phone.reloaded;
        yield* Fiber.interrupt(saving);
        expect(yield* pico.devices).toHaveLength(1);
        const app = yield* launched(phone.shell, yield* deviceStore);
        yield* app.until(isConnected);
      }).pipe(Effect.scoped),
  );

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
