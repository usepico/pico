import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import { holdingHashes } from "../test/hashes.ts";
import { booted, pairAndLeave, pairClient, rejection, resume, resumeClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { settled, until } from "../test/time.ts";

const { echo, feed } = ProbeApi.actions;
const cap = 8;

type Phone = Effect.Success<ReturnType<typeof resumeClient>>;

const answer = (phone: Phone) =>
  phone.call(echo.name, { text: "hi" }).pipe(
    Effect.map(({ _tag }) => _tag),
    Effect.catch(({ _tag }) => Effect.succeed(_tag)),
  );

// A pico that another phone is connected to as well, and a phone that is paired and not connected.
const twoPhones = Effect.gen(function* () {
  const { pico } = yield* booted;
  const other = yield* pairClient(pico, yield* pico.link, "other");
  const link = yield* pico.link;
  const credential = yield* pairAndLeave(pico, link);
  expect(yield* answer(other)).toBe("Success");
  return { pico, other, link, credential };
});

// One more connection of the phone, which the test can close.
const opened = <P extends Phone, E>(connecting: Effect.Effect<P, E, Scope.Scope>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const phone = yield* Scope.provide(connecting, scope);
    let closed = false;
    const close = Effect.suspend(() => {
      closed = true;
      return Scope.close(scope, Exit.void);
    });
    return {
      phone,
      answer: Effect.suspend(() => (closed ? Effect.succeed("closed") : answer(phone))),
      close,
    };
  });

describe("a paired phone's admitted connections", { timeout: 20_000 }, () => {
  it.effect(
    "are 8 at most, the oldest making room for the newest, and one that closes makes room for one, while another phone keeps working",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const other = yield* pairClient(pico, yield* pico.link, "other");
        const link = yield* pico.link;
        const first = yield* opened(pairClient(pico, link));
        const all: Array<Omit<typeof first, "phone">> = [first];
        const openOne = Effect.gen(function* () {
          all.push(yield* opened(resumeClient(pico, link, first.phone.credential)));
        });
        const working = Effect.gen(function* () {
          expect(yield* answer(other)).toBe("Success");
          return (yield* Effect.forEach(all, (each) => each.answer)).flatMap((tag, at) =>
            tag === "Success" ? [at] : [],
          );
        });
        for (let count = 2; count <= cap + 4; count++) {
          yield* openOne;
          const newest = Array.from({ length: count }, (_, at) => at).slice(-cap);
          expect(yield* working).toStrictEqual(newest);
        }
        for (const at of [0, 1, 2, 3, 6, 9]) yield* all[at]?.close ?? Effect.void;
        yield* openOne;
        yield* openOne;
        expect(yield* working).toStrictEqual([4, 5, 7, 8, 10, 11, 12, 13]);
        yield* openOne;
        expect(yield* working).toStrictEqual([5, 7, 8, 10, 11, 12, 13, 14]);
      }).pipe(Effect.scoped),
  );

  it.effect("are 8 at most also when 24 are let in at the same moment", () =>
    Effect.gen(function* () {
      const { pico, other, link, credential } = yield* twoPhones;
      const gate = yield* holdingHashes;
      const phones: Array<Phone> = [];
      yield* Effect.forkChild(
        Effect.replicateEffect(
          Effect.gen(function* () {
            const phone = yield* resumeClient(pico, link, credential);
            phones.push(phone);
            return yield* phone.subscribe(feed.name, {});
          }).pipe(Effect.exit),
          24,
          { concurrency: "unbounded" },
        ),
      );
      yield* until(() => gate.held() === 24);
      yield* gate.open;
      yield* until(() => pico.probe.feeding() === cap);
      yield* settled;
      expect(pico.probe.mostFeeding()).toBe(cap);
      const answers = yield* Effect.forEach(phones, answer);
      expect(answers.filter((tag) => tag === "Success")).toHaveLength(cap);
      expect(yield* answer(other)).toBe("Success");
    }).pipe(Effect.scoped),
  );

  it.effect("lose no place to connections that show the phone's id with a wrong token", () =>
    Effect.gen(function* () {
      const { pico, link, credential } = yield* twoPhones;
      const phones: Array<Phone> = [];
      for (let count = 1; count <= cap - 2; count++)
        phones.push(yield* resumeClient(pico, link, credential));
      const gate = yield* holdingHashes;
      const wrong = { ...credential, token: "wrong" };
      const strangers = yield* Effect.forkChild(
        Effect.replicateEffect(rejection(resume(pico, link, wrong)), 4, {
          concurrency: "unbounded",
        }),
      );
      yield* until(() => gate.held() === 4);
      yield* gate.letNewThrough;
      for (let count = 1; count <= 2; count++)
        phones.push(yield* resumeClient(pico, link, credential));
      const all = Array.from({ length: cap }, () => "Success");
      expect(yield* Effect.forEach(phones, answer)).toStrictEqual(all);
      yield* gate.open;
      expect(yield* Fiber.join(strangers)).toStrictEqual([
        "unknown",
        "unknown",
        "unknown",
        "unknown",
      ]);
      expect(yield* Effect.forEach(phones, answer)).toStrictEqual(all);
    }).pipe(Effect.scoped),
  );
});
