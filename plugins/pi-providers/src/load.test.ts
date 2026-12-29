import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import { untilSleeping } from "@usepico/kernel/testing";
import { Actions, Hooks, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { transcript } from "@usepico/transcript";
import { models } from "@usepico/models";
import { type ModelRef, ModelsApi } from "@usepico/models/api";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { makeFolder } from "../test/folder.ts";
import { fakeModel, redirectTo, reply } from "../test/fake-model.ts";
import { authFile, type ReplyInput, tempDir, user } from "../test/models.ts";

const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };
const LaterApi = Plugin.api("test/later", {});

type Caller = Actions | Uses<typeof ModelsApi.name>;

// The paths the kernel hands a plugin whose data is root/name.
const pathsIn = (root: string, name: string) => ({
  data: `${root}/${name}`,
  user: `${root}/user`,
  homedir: `${root}/home`,
});

const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
});

// Boots pico/models and pico/pi-providers, which runs beforeLoad when it starts loading pi-ai, beside
// test/later, which calls pico/models/reply.
const boot = (beforeLoad: Effect.Effect<void>, scope: Scope.Scope) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, { openai: "sk-test-0123456789" });
    yield* makeFolder(`${dir}/transcript`);
    yield* seedSettings(`${dir}/settings`, { "pico/pi-providers/authFile": file });
    const caller = yield* Deferred.make<Context.Context<Caller>>();
    const later = Plugin.define(LaterApi, {
      requires: [ModelsApi, KernelApi],
      setup: () =>
        Hooks.on(
          KernelApi.hooks.started,
          () =>
            Effect.asVoid(
              Effect.flatMap(Effect.context<Caller>(), (context) =>
                Deferred.succeed(caller, context),
              ),
            ),
          { stage: "extend" },
        ),
    });
    yield* Layer.buildWithScope(
      Kernel.layer({
        plugins: [
          { definition: transcript, paths: pathsIn(dir, "transcript") },
          { definition: images, paths: pathsIn(dir, "images") },
          { definition: models, paths: pathsIn(dir, "models") },
          { definition: settings, paths: pathsIn(dir, "settings") },
          {
            definition: piProvidersPlugin({ beforeLoad, fetch: redirectTo(fake.url) }),
            paths: pathsIn(dir, "pi-providers"),
          },
          { definition: later, paths: pathsIn(dir, "later") },
        ],
      }),
      scope,
    );
    const call = (input: ReplyInput) =>
      Effect.flatMap(Deferred.await(caller), (services) =>
        Actions.call(ModelsApi.actions.reply, input).pipe(Effect.provideContext(services)),
      );
    const list = (input: { readonly ready?: true }) =>
      Effect.flatMap(Deferred.await(caller), (services) =>
        Actions.call(ModelsApi.actions.list, input).pipe(Effect.provideContext(services)),
      );
    return { fake, dir, call, list };
  });

// A load that tells when it starts, then waits for open.
const gated = Effect.gen(function* () {
  const loading = yield* Deferred.make<void>();
  const open = yield* Deferred.make<void>();
  return {
    loading,
    open,
    beforeLoad: Effect.andThen(Deferred.succeed(loading, undefined), Deferred.await(open)),
  };
});

describe("pico/pi-providers's pi-ai load", () => {
  it.effect("starts after the boot, without any call", () =>
    Effect.gen(function* () {
      const loading = yield* Deferred.make<void>();
      yield* boot(Deferred.succeed(loading, undefined).pipe(Effect.asVoid), yield* Effect.scope);
      expect(yield* Deferred.isDone(loading)).toBe(false);
      yield* Deferred.await(loading);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "starts at a call made before the boot started it, so a started handler gets its answer",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const dir = yield* tempDir;
        const file = yield* authFile(dir, { openai: "sk-test-0123456789" });
        const ask = Actions.call(ModelsApi.actions.reply, {
          model: gpt5,
          messages: [user("打印机打印不了")],
        });
        const answered = yield* Deferred.make<
          Effect.Success<typeof ask>,
          Effect.Error<typeof ask>
        >();
        const early = Plugin.define(LaterApi, {
          requires: [ModelsApi, KernelApi],
          setup: () =>
            Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Deferred.into(ask, answered)), {
              stage: "init",
            }),
        });
        yield* makeFolder(`${dir}/transcript`);
        yield* seedSettings(`${dir}/settings`, { "pico/pi-providers/authFile": file });
        fake.answer([reply([{ type: "text", text: "先看一下电源" }])]);
        yield* Layer.buildWithScope(
          Kernel.layer({
            plugins: [
              { definition: transcript, paths: pathsIn(dir, "transcript") },
              { definition: images, paths: pathsIn(dir, "images") },
              { definition: models, paths: pathsIn(dir, "models") },
              { definition: settings, paths: pathsIn(dir, "settings") },
              {
                definition: piProvidersPlugin({ fetch: redirectTo(fake.url) }),
                paths: pathsIn(dir, "pi-providers"),
              },
              { definition: early, paths: pathsIn(dir, "early") },
            ],
          }),
          yield* Effect.scope,
        );
        expect(yield* Deferred.await(answered)).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "先看一下电源" }],
        });
        expect(fake.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("runs once for the boot and every call made while it runs", () =>
    Effect.gen(function* () {
      const { loading, open, beforeLoad } = yield* gated;
      let runs = 0;
      const counted = Effect.andThen(
        Effect.sync(() => runs++),
        beforeLoad,
      );
      const { fake, call } = yield* boot(counted, yield* Effect.scope);
      yield* Deferred.await(loading);
      fake.answer([reply([{ type: "text", text: "先看一下电源" }])]);
      const answers = yield* Effect.forkChild(
        Effect.forEach(
          ["打印机打印不了", "还是不行"],
          (text) => call({ model: gpt5, messages: [user(text)] }),
          { concurrency: "unbounded" },
        ),
      );
      yield* settle;
      expect(answers.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(open, undefined);
      expect(yield* Fiber.join(answers)).toMatchObject([{ _tag: "Reply" }, { _tag: "Reply" }]);
      expect(runs).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is waited for by a reply that asks for pi's providers, however slow, rather than losing them",
    () =>
      Effect.gen(function* () {
        const { loading, open, beforeLoad } = yield* gated;
        const { fake, call } = yield* boot(beforeLoad, yield* Effect.scope);
        yield* Deferred.await(loading);
        fake.answer([reply([{ type: "text", text: "先看一下电源" }])]);
        const answer = yield* Effect.forkChild(
          call({ model: gpt5, messages: [user("打印机打印不了")] }),
        );
        yield* untilSleeping(10 * 60_000);
        yield* settle;
        yield* TestClock.adjust("9 minutes");
        yield* Deferred.succeed(open, undefined);
        expect(yield* Fiber.join(answer)).toMatchObject({ _tag: "Reply" });
      }).pipe(Effect.scoped),
  );

  it.effect("fails every call with its message when it fails, and lists no provider as ready", () =>
    Effect.gen(function* () {
      const { loading, open, beforeLoad } = yield* gated;
      const { dir, call, list } = yield* boot(beforeLoad, yield* Effect.scope);
      yield* Deferred.await(loading);
      const fs = yield* FileSystem.FileSystem;
      const copies = `${dir}/pi-providers/credentials`;
      yield* fs.remove(copies, { recursive: true });
      yield* fs.chmod(`${dir}/pi-providers`, 0o500);
      yield* Effect.addFinalizer(() => Effect.orDie(fs.chmod(`${dir}/pi-providers`, 0o700)));
      const refused = yield* Effect.flip(fs.makeDirectory(copies));
      yield* Deferred.succeed(open, undefined);
      expect(yield* list({ ready: true })).toEqual([]);
      expect(yield* list({})).toContainEqual(expect.objectContaining(gpt5));
      const answers = yield* Effect.forEach(["Hi.", "Hi again."], (text) =>
        Effect.result(call({ model: gpt5, messages: [user(text)] })),
      );
      expect(
        answers.map((answer) =>
          Result.isFailure(answer)
            ? { _tag: answer.failure.reason._tag, message: answer.failure.message }
            : answer,
        ),
      ).toStrictEqual([
        { _tag: "Failed", message: refused.message },
        { _tag: "Failed", message: refused.message },
      ]);
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("is interrupted when the kernel closes while it runs, and the kernel closes", () =>
    Effect.gen(function* () {
      const loading = yield* Deferred.make<void>();
      const interrupted = yield* Deferred.make<void>();
      const endless = Deferred.succeed(loading, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
      );
      const scope = yield* Scope.make();
      yield* boot(endless, scope);
      yield* Deferred.await(loading);
      yield* Scope.close(scope, Exit.void);
      expect(yield* Deferred.isDone(interrupted)).toBe(true);
    }).pipe(Effect.scoped),
  );
});
