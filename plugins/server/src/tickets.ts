import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { makeToken } from "./token.ts";

const spendWithin = Duration.seconds(10);

export interface Tickets {
  readonly issue: Effect.Effect<string>;
  readonly spend: (given: string | null) => Effect.Effect<boolean>;
}

const encoder = new TextEncoder();

const hashOf = (ticket: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, encoder.encode(ticket))).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

export const makeTickets = Effect.sync((): Tickets => {
  // Each unspent ticket's hash, which says nothing about the ticket through how long a lookup takes.
  const expiries = new Map<string, number>();
  return {
    issue: Effect.gen(function* () {
      const ticket = yield* makeToken;
      const hash = yield* hashOf(ticket);
      const now = yield* Clock.currentTimeMillis;
      for (const [each, expiresAt] of expiries) if (expiresAt <= now) expiries.delete(each);
      expiries.set(hash, now + Duration.toMillis(spendWithin));
      return ticket;
    }),
    spend: (given) =>
      given === null
        ? Effect.succeed(false)
        : Effect.gen(function* () {
            const hash = yield* hashOf(given);
            const expiresAt = expiries.get(hash);
            expiries.delete(hash);
            return expiresAt !== undefined && (yield* Clock.currentTimeMillis) < expiresAt;
          }),
  };
});
