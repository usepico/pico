import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { tokenMatches } from "./token.ts";

const guarded = (token: string) =>
  Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
    const given = new URL(request.url, "http://127.0.0.1").searchParams.get("token");
    return HttpServerResponse.empty({ status: tokenMatches(token, given) ? 404 : 401 });
  });

export const listen = (token: string) =>
  Effect.gen(function* () {
    const server = yield* BunHttpServer.make({ hostname: "127.0.0.1", port: 0 });
    if (server.address._tag === "UnixPathAddress")
      return yield* Effect.die("the daemon listens on TCP, not on a Unix socket");
    yield* server.serve(guarded(token));
    return server.address.port;
  });
