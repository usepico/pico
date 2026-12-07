import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunStdio from "@effect/platform-bun/BunStdio";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import type * as Path from "effect/Path";
import * as Host from "@pico/host";
import models from "@pico/plugin-models";
import { daemonUrl, protocolVersion } from "@pico/protocol";
import { bootStepLine } from "./boot-step-line.ts";
import { daemonPlugin } from "./daemon-plugin.ts";
import { removeDaemonFile, writeDaemonFile } from "./daemon-file.ts";
import { reported, teardown } from "./exit-code.ts";
import { homeDir } from "./home-dir.ts";
import { holdHomeLock } from "./home-lock.ts";
import { listen } from "./listener.ts";
import { picoPlugin } from "./pico-plugin.ts";
import { restartHold } from "./restart-hold.ts";
import { makeToken } from "./token.ts";

const platform = Layer.mergeAll(
  BunFileSystem.layer,
  BunPath.layer,
  BunStdio.layer,
  SecureRandom.layerWebCrypto,
);

interface Options {
  readonly idleSeconds: number;
  readonly maxRequestBytes: number;
  readonly models?: typeof models;
  readonly stepLimits?: {
    readonly importDeadline: Duration.Duration;
    readonly setupTimeout: Duration.Duration;
  };
}

const onBootStep = (step: Host.BootStep) => Console.log(bootStepLine(step));

const daemon = ({ idleSeconds, maxRequestBytes, stepLimits, ...options }: Options) =>
  Effect.gen(function* () {
    const home = yield* homeDir;
    yield* holdHomeLock(home);
    yield* Effect.addFinalizer(() => Effect.logInfo("closed the host"));
    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const hold = yield* restartHold;
    const builtins = [daemonPlugin(home, services, hold), picoPlugin, options.models ?? models];
    const host = yield* Layer.build(Host.layer({ home, builtins, onBootStep, ...stepLimits }));
    yield* Effect.addFinalizer(() => hold.reached);
    yield* Effect.addFinalizer(() => Effect.logInfo("closing the host"));
    const token = yield* makeToken;
    yield* Effect.addFinalizer(() => removeDaemonFile(home, token));
    const client = Context.get(host, Host.Client);
    const port = yield* listen({ client, token, idleSeconds, maxRequestBytes });
    yield* writeDaemonFile(home, { pid: process.pid, port, token, protocolVersion });
    yield* Console.log(`pico-daemon ready ${daemonUrl(port)}`);
    return yield* Effect.never;
  }).pipe(Effect.scoped);

export const runDaemon = (options: Options) =>
  BunRuntime.runMain(
    daemon(options).pipe(
      Effect.onError(reported),
      Effect.provide(platform),
      Effect.provideService(Logger.LogToStderr, true),
    ),
    { disableErrorReporting: true, teardown },
  );
