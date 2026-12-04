import * as Effect from "effect/Effect";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Schema from "effect/Schema";
import type { CallOptions, Outcome, SessionId } from "@pico/plugin-api";
import { Call } from "./call.ts";
import { Initialize, protocolVersion } from "./protocol-version.ts";

export class PicoRpcs extends RpcGroup.make(Initialize, Call) {}

export const handlers = (
  call: (
    action: string,
    input: Schema.Json,
    options: CallOptions & { readonly session?: SessionId },
  ) => Effect.Effect<Outcome>,
) =>
  PicoRpcs.toLayer({
    Initialize: () => Effect.succeed({ protocolVersion }),
    Call: ({ action, input, ...options }) => call(action, input, options),
  });
