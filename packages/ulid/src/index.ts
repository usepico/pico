import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// Ids of one millisecond sort in no set order, and after the clock is set back a later id can sort
// first.
export const newUlid = Effect.gen(function* () {
  let time = yield* Clock.currentTimeMillis;
  let head = "";
  for (let at = 0; at < 10; at++) {
    head = alphabet[time % 32] + head;
    time = Math.floor(time / 32);
  }
  let tail = "";
  for (let at = 0; at < 16; at++) tail += alphabet[yield* Random.nextIntBetween(0, 31)];
  return head + tail;
});
