import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Kernel from "@pico/kernel";
import {
  type ActionFailed,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@pico/kernel-api";
import { transcript } from "@pico/plugin-transcript";
import { InputId, SessionId, TranscriptApi } from "@pico/plugin-transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const inputId = (n: number) =>
  InputId.make(`01KDVDNAZ9GMVY4WD7SY${n.toString().padStart(6, "0")}`);

export const ChatApi = Plugin.api("test/chat", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

export const dataDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = `${yield* fs.makeTempDirectoryScoped()}/plugin-transcript`;
  yield* fs.makeDirectory(dir);
  return dir;
}).pipe(Effect.provide(BunFileSystem.layer));

export const asChat = <A>(dir: string, script: Script<A>) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A, ActionFailed>();
    const chat = Plugin.define(ChatApi, {
      requires: [TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(KernelApi.hooks.started, () =>
            Effect.asVoid(
              Effect.forkIn(
                Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                  Deferred.done(done, exit),
                ),
                scope,
              ),
            ),
          );
        }),
    });
    const plugins = [
      { definition: transcript, settings: {}, dataDir: dir },
      { definition: chat, settings: {}, dataDir: `${dir}-chat` },
    ];
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  });
