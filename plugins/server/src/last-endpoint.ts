import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Endpoint } from "./endpoint.ts";
import { endpointJson, writeEndpointFile } from "./server-file.ts";
import { makeToken } from "./token.ts";

// What pico/server listened on last time, kept after it stops so that the next start of the same
// home keeps the endpoint its clients know. server.json, by contrast, exists only while it runs.
const lastEndpointIn = (dataDir: string) => `${dataDir}/last-endpoint.json`;

export interface Reuse {
  readonly token: string;
  readonly port: number | undefined;
}

// A missing file, or one that holds no endpoint, starts afresh with a new token. A file that exists
// but cannot be read fails, so pico/server never replaces a token it could not see.
export const readLastEndpoint = (dataDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(lastEndpointIn(dataDir)).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(Option.none<string>()),
      ),
    );
    const last = Option.flatMap(text, Schema.decodeUnknownOption(endpointJson));
    if (Option.isSome(last)) return { token: last.value.token, port: last.value.port };
    const fresh: Reuse = { token: yield* makeToken, port: undefined };
    return fresh;
  }).pipe(Effect.provide(BunFileSystem.layer));

export const writeLastEndpoint = (dataDir: string, endpoint: Endpoint) =>
  writeEndpointFile(dataDir, lastEndpointIn(dataDir), endpoint);
