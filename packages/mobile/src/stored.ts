import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Endpoint } from "@usepico/server/protocol";

// The part of expo-secure-store the app uses. Either call may throw when the keychain fails.
export interface Keychain {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

const key = "pico-next.endpoint";

const Stored = Schema.fromJsonString(Endpoint);

const attempt = <A>(use: () => A): Result.Result<A, string> => {
  try {
    return Result.succeed(use());
  } catch (error) {
    return Result.fail(error instanceof Error ? error.message : String(error));
  }
};

// A stored value that does not decode counts as none; a keychain that fails gives its problem.
export const storedEndpoint = (keychain: Keychain): Result.Result<Endpoint | undefined, string> =>
  Result.map(
    attempt(() => keychain.getItem(key)),
    (value) => Option.getOrUndefined(Schema.decodeUnknownOption(Stored)(value)),
  );

export const storeEndpoint = (
  keychain: Keychain,
  endpoint: Endpoint,
): Result.Result<void, string> =>
  attempt(() => keychain.setItem(key, Schema.encodeSync(Stored)(endpoint)));
