import * as Effect from "effect/Effect";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import { connect, type DaemonFile, type ProtocolMismatch, readDaemonFile } from "@pico/protocol";
import { Unavailable } from "./exit-code.ts";
import { home } from "./home.ts";

export const daemonFile = Effect.gen(function* () {
  const dir = yield* home;
  const file = yield* readDaemonFile(dir).pipe(
    Effect.mapError(
      (error) =>
        new Unavailable({
          message:
            error._tag === "NotRunning"
              ? error.message
              : `cannot read the daemon.json of ${dir}: ${error.message}`,
        }),
    ),
  );
  return { home: dir, file };
});

export const mismatchText = (mismatch: ProtocolMismatch) =>
  `the daemon speaks protocol version ${mismatch.daemon}, and this pico-agent speaks version ${mismatch.client}`;

export const reached = (file: DaemonFile) =>
  connect(file).pipe(
    Effect.catchTag("NotRunning", (error) =>
      Effect.fail(new Unavailable({ message: error.message })),
    ),
  );

export const daemonClient = Effect.flatMap(daemonFile, ({ file }) =>
  reached(file).pipe(
    Effect.catchTag("ProtocolMismatch", (mismatch) =>
      Effect.fail(new Unavailable({ message: mismatchText(mismatch) })),
    ),
  ),
);

const seen = (reason: RpcClientError.RpcClientError["reason"]) =>
  reason._tag === "SocketCloseError" ? `closed with code ${reason.code}` : reason._tag;

export const lostConnection =
  (consequence: string) =>
  (error: RpcClientError.RpcClientError): Effect.Effect<never, Unavailable> =>
    error.reason._tag === "RpcClientDefect"
      ? Effect.die(error)
      : Effect.fail(
          new Unavailable({
            message: `lost the connection to the daemon (${seen(error.reason)})${consequence}`,
          }),
        );
