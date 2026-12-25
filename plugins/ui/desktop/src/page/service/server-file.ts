import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as PlatformError from "effect/PlatformError";
import { type Endpoint, type NotRunning, readServerFile } from "@usepico/server/protocol";
import { type ConnectionSource, loopback } from "@usepico/ui-page/front-end";
import type { Launch } from "@usepico/ui-page/launch";
import { serverJsonRoute } from "../../launch.ts";

const failed = (path: string, tag: PlatformError.SystemErrorTag, code?: string) =>
  PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method: "readFile",
    pathOrDescriptor: path,
    ...(code === undefined ? {} : { cause: { code } }),
  });

// The window cannot read the disk; the main process serves server.json at serverJsonRoute instead.
const routeFiles = (client: HttpClient.HttpClient, origin: string) =>
  FileSystem.makeNoop({
    readFile: (path) =>
      client.get(`${origin}${serverJsonRoute}`).pipe(
        Effect.flatMap((response) =>
          response.status === 200
            ? Effect.map(response.arrayBuffer, (bytes) => new Uint8Array(bytes))
            : response.status === 404
              ? Effect.fail(failed(path, "NotFound"))
              : Effect.flatMap(response.text, (code) => Effect.fail(failed(path, "Unknown", code))),
        ),
        Effect.catchTag("HttpClientError", (error) =>
          Effect.fail(failed(path, "Unknown", error.reason._tag)),
        ),
        Effect.scoped,
      ),
  });

const readEndpoint = (
  serverDir: string,
  origin: string,
): Effect.Effect<Endpoint, NotRunning, HttpClient.HttpClient> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    readServerFile(serverDir).pipe(
      Effect.provideService(FileSystem.FileSystem, routeFiles(client, origin)),
    ),
  );

export const fromServerJson = (launch: Launch, origin: string): ConnectionSource =>
  launch._tag === "NoHome"
    ? Effect.fail({ message: launch.problem })
    : readEndpoint(launch.serverDir, origin).pipe(
        Effect.map(loopback),
        Effect.provide(FetchHttpClient.layer),
      );
