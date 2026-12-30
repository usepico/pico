import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as Schema from "effect/Schema";

export const HostId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("HostId"),
);
export type HostId = typeof HostId.Type;

export const hostIdOf = (publicKey: Uint8Array): HostId =>
  HostId.make(bytesToHex(sha256(publicKey)));
