import * as Effect from "effect/Effect";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import {
  connect,
  type DaemonFile,
  type NotRunning,
  type ProtocolMismatch,
  readDaemonFile,
} from "@pico/protocol";
import { Unavailable } from "./exit-code.ts";
import { home } from "./home.ts";

const nextStep: Readonly<Record<NotRunning["reason"]["_tag"], string>> = {
  NoDaemonFile: "; start it with pico-agent daemon start",
  NothingListens: "; start it with pico-agent daemon start",
  TokenRefused: "; start it with pico-agent daemon start",
  NoAnswer: "; restart it with pico-agent daemon restart",
  Other: "",
};

const unreachable = (error: NotRunning) =>
  new Unavailable({ message: `${error.message}${nextStep[error.reason._tag]}` });

export const daemonFile = Effect.gen(function* () {
  const dir = yield* home;
  const file = yield* readDaemonFile(dir).pipe(
    Effect.mapError((error) =>
      error._tag === "NotRunning"
        ? unreachable(error)
        : new Unavailable({ message: `cannot read the daemon.json of ${dir}: ${error.message}` }),
    ),
  );
  return { home: dir, file };
});

export const mismatchText = (mismatch: ProtocolMismatch) =>
  `the daemon speaks protocol version ${mismatch.daemon}, and this pico-agent speaks version ${mismatch.client}`;

export const reached = (file: DaemonFile) =>
  connect(file).pipe(Effect.catchTag("NotRunning", (error) => Effect.fail(unreachable(error))));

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
