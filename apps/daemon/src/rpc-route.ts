import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Scope from "effect/Scope";
import { tokenMatches } from "./token.ts";

export const rpcRoute = (
  rpc: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    Scope.Scope | HttpServerRequest.HttpServerRequest
  >,
  token: string,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname !== "/rpc") return HttpServerResponse.empty({ status: 404 });
    if (!tokenMatches(token, url.searchParams.get("token")))
      return HttpServerResponse.empty({ status: 401 });
    return yield* rpc;
  }).pipe(Effect.interruptible);
