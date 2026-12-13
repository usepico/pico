import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunStdio from "@effect/platform-bun/BunStdio";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { daemon } from "./daemon.ts";
import { reported, teardown } from "./exit-code.ts";

const platform = Layer.mergeAll(
  BunFileSystem.layer,
  BunPath.layer,
  BunStdio.layer,
  SecureRandom.layerWebCrypto,
);

BunRuntime.runMain(
  daemon.pipe(
    Effect.onError(reported),
    Effect.provide(platform),
    Effect.provideService(Logger.LogToStderr, true),
  ),
  { disableErrorReporting: true, teardown },
);
