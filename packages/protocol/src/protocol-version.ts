import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

export const protocolVersion = 1;

const Version = Schema.Struct({ protocolVersion: Schema.Int });

export const Initialize = Rpc.make("Initialize", { payload: Version, success: Version });
