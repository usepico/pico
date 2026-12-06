import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { HandlerServices } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { type Builtins, builtins } from "./boot.ts";
import { offeredAt, probedAt } from "./probes.ts";

export const probe = `${import.meta.dirname}/roots/probes/probe`;

export const hosted = (
  home: string,
  options: {
    readonly builtins?: Builtins;
    readonly fileSystem?: Layer.Layer<FileSystem.FileSystem>;
  } = {},
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Host.layer({ home, builtins: options.builtins ?? builtins }),
    );
    const data = `${home}/data/probe`;
    const probed = yield* Effect.promise(() => probedAt(data).promise);
    return {
      report: Context.get(context, Host.BootReport),
      client: Context.get(context, Host.Client),
      listed: probed.listed,
      got: probed.got,
      offered: Effect.promise(() => offeredAt(data).promise),
      call: <A, E>(effect: Effect.Effect<A, E, HandlerServices>) =>
        Effect.provide(effect, probed.services),
    };
  }).pipe(Effect.provide(Layer.merge(options.fileSystem ?? BunFileSystem.layer, BunPath.layer)));
