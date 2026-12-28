import type { Keychain } from "../src/keychain.ts";

// A keychain in memory that a test can make fail or hold, shared by the homes of one test.
export interface FakeKeychain extends Keychain {
  readonly entries: Map<string, string>;
  readonly calls: Array<string>;
  failWith: string | undefined;
  hold: Promise<void> | undefined;
  // Makes set slower than delete, so that calls that do not wait for each other finish out of order.
  slowSet: boolean;
}

export const fakeKeychain = (): FakeKeychain => {
  const entries = new Map<string, string>();
  const calls: Array<string> = [];
  const keychain: FakeKeychain = {
    entries,
    calls,
    failWith: undefined,
    hold: undefined,
    slowSet: false,
    get: async (service, name) => {
      calls.push(`get ${name}`);
      await keychain.hold;
      if (keychain.failWith !== undefined) throw new Error(keychain.failWith);
      return entries.get(`${service}\n${name}`) ?? null;
    },
    set: async (service, name, value) => {
      calls.push(`set ${name}`);
      await keychain.hold;
      if (keychain.slowSet) for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      if (keychain.failWith !== undefined) throw new Error(`${keychain.failWith} ${value}`);
      entries.set(`${service}\n${name}`, value);
    },
    delete: async (service, name) => {
      calls.push(`delete ${name}`);
      await keychain.hold;
      if (keychain.failWith !== undefined) throw new Error(keychain.failWith);
      entries.delete(`${service}\n${name}`);
    },
  };
  return keychain;
};
