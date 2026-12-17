import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Endpoint } from "@usepico/server/protocol";

// The part of expo-secure-store the app uses.
export interface Keychain {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

const key = "pico-next.endpoint";

const Stored = Schema.fromJsonString(Endpoint);

// A stored value that does not decode counts as none.
export const storedEndpoint = (keychain: Keychain): Endpoint | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Stored)(keychain.getItem(key)));

export const storeEndpoint = (keychain: Keychain, endpoint: Endpoint) =>
  keychain.setItem(key, Schema.encodeSync(Stored)(endpoint));
