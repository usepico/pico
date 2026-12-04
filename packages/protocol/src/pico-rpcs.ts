import * as Effect from "effect/Effect";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type { ActionFailed, CallOptions, Outcome, SessionId } from "@pico/plugin-api";
import { Call } from "./call.ts";
import { Initialize, protocolVersion } from "./protocol-version.ts";
import { Subscribe } from "./subscribe.ts";

export class PicoRpcs extends RpcGroup.make(Initialize, Call, Subscribe) {}

interface Verbs {
  readonly call: (
    action: string,
    input: Schema.Json,
    options: CallOptions & { readonly session?: SessionId },
  ) => Effect.Effect<Outcome>;
  readonly subscribe: (
    action: string,
    input: Schema.Json,
    options: { readonly session?: SessionId },
  ) => Stream.Stream<Schema.Json, ActionFailed>;
}

export const handlers = ({ call, subscribe }: Verbs) =>
  PicoRpcs.toLayer({
    Initialize: () => Effect.succeed({ protocolVersion }),
    Call: ({ action, input, ...options }) => call(action, input, options),
    Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),
  });
