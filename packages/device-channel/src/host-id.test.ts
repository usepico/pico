import { assert, describe, it } from "@effect/vitest";
import { generateNoiseKeyPair, hostIdOf } from "./index.ts";

describe("hostIdOf", () => {
  it("is the SHA-256 of the 32 key bytes in 64 lowercase hex characters", () => {
    assert.strictEqual(
      hostIdOf(new Uint8Array(32)),
      "66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925",
    );
  });

  it("differs between keys and repeats for one key", () => {
    const [first, second] = [generateNoiseKeyPair(), generateNoiseKeyPair()];
    assert.strictEqual(hostIdOf(first.publicKey), hostIdOf(first.publicKey));
    assert.notStrictEqual(hostIdOf(first.publicKey), hostIdOf(second.publicKey));
  });
});
