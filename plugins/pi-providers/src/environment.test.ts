// Imports nothing that loads pi-ai, so pico/pi-providers's setup is the first to load it.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Kernel from "@usepico/kernel";
import { Actions, Hooks, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { transcript } from "@usepico/transcript";
import { models } from "@usepico/models";
import { ModelsApi } from "@usepico/models/api";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { makeFolder } from "../test/folder.ts";
import { treeOf } from "../test/tree.ts";

const CallerApi = Plugin.api("test/caller", {});

const topOf = (dir: string) =>
  Effect.sync(() => [...new Bun.Glob("*").scanSync({ cwd: dir, dot: true, onlyFiles: false })]);

// pi-utils reads omp's .env files under $HOME/$PI_CONFIG_DIR; Bun reads HOME once, at startup.
const configDirFor = (dir: string): string => {
  const from = (Bun.env.HOME ?? "").split("/").filter(Boolean);
  const to = dir.split("/").filter(Boolean);
  let shared = 0;
  while (shared < from.length && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
};

const withEnv = (name: string, value: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env[name];
      Bun.env[name] = value;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env[name];
        else Bun.env[name] = before;
      }),
  );

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

describe("pico/pi-providers", () => {
  it.effect(
    "leaves the process environment as it was, though omp's .env files set variables, and writes no file under omp's directory or the working directory, while it loads and sends",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const omp = yield* fs.makeTempDirectoryScoped();
        const data = yield* fs.makeTempDirectoryScoped();
        const logins = yield* fs.makeTempDirectoryScoped();
        yield* fs.makeDirectory(`${omp}/agent`);
        yield* fs.writeFileString(`${omp}/.env`, "PICO_OMP_DOTENV=from-omp\n");
        yield* fs.writeFileString(`${omp}/agent/.env`, "PICO_AGENT_DOTENV=from-agent\n");
        yield* withEnv("PI_CONFIG_DIR", configDirFor(omp));
        const before = { ...Bun.env };
        const ompBefore = yield* treeOf(omp);
        const cwdBefore = yield* topOf(process.cwd());
        let send: Fetch = () => Promise.reject(new Error("no request expected yet"));
        const ready =
          yield* Deferred.make<Context.Context<Actions | Uses<typeof ModelsApi.name>>>();
        const caller = Plugin.define(CallerApi, {
          requires: [ModelsApi, KernelApi],
          setup: () =>
            Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.flatMap(Effect.context<Actions | Uses<typeof ModelsApi.name>>(), (context) =>
                  Deferred.succeed(ready, context),
                ),
              { stage: "extend" },
            ),
        });
        const authFile = `${logins}/agent.db`;
        yield* makeFolder(`${data}/transcript`);
        yield* seedSettings(`${data}/settings`, { "pico/pi-providers/authFile": authFile });
        yield* Layer.build(
          Kernel.layer({
            plugins: [
              {
                definition: transcript,
                paths: {
                  data: `${data}/transcript`,
                  user: `${data}/user`,
                  homedir: `${data}/home`,
                },
              },
              {
                definition: images,
                paths: { data: `${data}/images`, user: `${data}/user`, homedir: `${data}/home` },
              },
              {
                definition: models,
                paths: { data: `${data}/models`, user: `${data}/user`, homedir: `${data}/home` },
              },
              {
                definition: settings,
                paths: { data: `${data}/settings`, user: `${data}/user`, homedir: `${data}/home` },
              },
              {
                definition: piProvidersPlugin({ fetch: (input, init) => send(input, init) }),
                paths: {
                  data: `${data}/pi-providers`,
                  user: `${data}/user`,
                  homedir: `${data}/home`,
                },
              },
              {
                definition: caller,
                paths: { data: `${data}/caller`, user: `${data}/user`, homedir: `${data}/home` },
              },
            ],
          }),
        );
        const context = yield* Deferred.await(ready);
        const ask = (provider: string, model: string) =>
          Actions.call(ModelsApi.actions.reply, {
            model: { provider, model },
            messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
            cacheKey: "01KDVDNA006WS0A7AS7VS1T4TR",
          }).pipe(Effect.provideContext(context));
        expect(yield* ask("openai", "gpt-5")).toMatchObject({
          _tag: "Error",
          error: { _tag: "Rejected", message: expect.stringContaining(authFile) },
        });
        expect({ ...Bun.env }).toEqual(before);

        // pi-ai is loaded now, so the test's own imports of it change nothing more.
        const { fakeModel, redirectTo, reply } = yield* Effect.promise(
          () => import("../test/fake-model.ts"),
        );
        const { authFile: writeLogins, copilotKey } = yield* Effect.promise(
          () => import("../test/models.ts"),
        );
        yield* writeLogins(logins, { "github-copilot": copilotKey, "openai-codex": "key-1" });
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        send = redirectTo(fake.url);
        yield* ask("github-copilot", "claude-opus-5.5");
        yield* ask("openai-codex", "gpt-5.6-luna");
        expect(fake.seen.map(({ path }) => path.split("/").at(-1))).toEqual([
          "messages",
          "responses",
        ]);
        expect({ ...Bun.env }).toEqual(before);
        expect(Bun.env.PICO_OMP_DOTENV).toBeUndefined();
        expect(Bun.env.PICO_AGENT_DOTENV).toBeUndefined();
        expect(yield* treeOf(omp)).toEqual(ompBefore);
        expect(yield* topOf(process.cwd())).toEqual(cwdBefore);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
