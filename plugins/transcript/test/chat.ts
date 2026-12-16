import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

export const ChatApi = Plugin.api("test/chat", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | KernelService
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof KernelApi.name>
  | Scope.Scope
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
      requires: [TranscriptApi, KernelApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    const plugins = [
      {
        definition: transcript,
        settings: {},
        paths: { data: dir, user: `${dir}-user`, homedir: `${dir}-home` },
      },
      {
        definition: chat,
        settings: {},
        paths: { data: `${dir}-chat`, user: `${dir}-user`, homedir: `${dir}-home` },
      },
    ];
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  });

type Write = typeof TranscriptApi.actions.write.input.Type;

export const written = (session: SessionId, entries: Write["entries"]) =>
  Effect.flatMap(Actions.call(TranscriptApi.actions.write, { session, entries }), (answer) =>
    answer._tag === "Written" ? Effect.succeed(answer.seqs) : Effect.die(answer),
  );
