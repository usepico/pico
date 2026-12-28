import { describe, expect, it } from "@effect/vitest";
import { keychainOver } from "@usepico/settings";

describe("the keychain of pico/settings", () => {
  it("keeps a Windows credential on this computer", async () => {
    const stored: Array<unknown> = [];
    const secrets = {
      set: (options: unknown) => {
        stored.push(options);
        return Promise.resolve();
      },
    };
    await keychainOver(secrets as never).set("pico-secrets-0", "me/linear/token", "lin_test_4711");
    expect(stored).toStrictEqual([
      {
        service: "pico-secrets-0",
        name: "me/linear/token",
        value: "lin_test_4711",
        persist: "local",
      },
    ]);
  });
});
