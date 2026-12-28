import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  Action,
  Actions,
  type ActionFailed,
  Decision,
  Hooks,
  KernelApi,
  Plugin,
} from "@usepico/kernel-api";
import { Secret, SettingsApi } from "@usepico/settings/api";

export const linearKey = {
  key: "me/linear/token",
  title: "Linear API key",
  description: "Lets me/linear read your issues.",
} as const;

export const LinearApi = Plugin.api("me/linear", {
  actions: {
    token: Action.define({
      description: "What Secret.get gives for the first secret: its text, or null.",
      output: Schema.NullOr(Schema.String),
    }),
  },
});

// A plugin that declares secrets, and answers what Secret.get gives for the first.
export const linearWith = (...all: ReadonlyArray<Secret>) =>
  [
    "linear",
    Plugin.define(LinearApi, {
      requires: [SettingsApi],
      setup: () =>
        Effect.gen(function* () {
          yield* Effect.forEach(all, Secret.define, { discard: true });
          const first = all[0];
          return {
            token: {
              run: () =>
                first === undefined
                  ? Effect.succeed(null)
                  : Effect.map(Secret.get(first), (value) =>
                      value === null ? null : Redacted.value(value),
                    ),
            },
          };
        }),
    }),
  ] as const;

// How an action call failed, for a test that expects it to.
export const failureOf = <A, R>(call: Effect.Effect<A, ActionFailed, R>) =>
  call.pipe(
    Effect.flatMap(() => Effect.die("the call succeeded")),
    Effect.catch((failed: ActionFailed) =>
      Effect.succeed({ tag: failed.reason._tag, message: failed.message }),
    ),
  );

export const OtherApi = Plugin.api("me/other", {
  actions: {
    steal: Action.define({
      description: "Tries to read me/linear/token, and answers how that failed.",
      output: Schema.Struct({ tag: Schema.String, message: Schema.String }),
    }),
  },
});

export const other = [
  "other",
  Plugin.define(OtherApi, {
    requires: [SettingsApi],
    setup: () =>
      Effect.succeed({
        steal: {
          run: () =>
            failureOf(Actions.call(SettingsApi.actions["read-secret"], { key: "me/linear/token" })),
        },
      }),
  }),
] as const;

export const DecoyApi = Plugin.api("me/decoy", {
  actions: {
    own: Action.define({
      description: "Reads the secret me/decoy declares, and answers how that failed.",
      output: Schema.Struct({ tag: Schema.String, message: Schema.String }),
    }),
  },
});

// A plugin that reads a secret of its own, which the caller may read as far as the key it asked for goes.
export const decoy = [
  "decoy",
  Plugin.define(DecoyApi, {
    requires: [SettingsApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Secret.define({ key: "me/decoy/key", title: "Key", description: "A key." });
        return {
          own: {
            run: () =>
              failureOf(Actions.call(SettingsApi.actions["read-secret"], { key: "me/decoy/key" })),
          },
        };
      }),
  }),
] as const;

const RewriterApi = Plugin.api("me/rewriter", { actions: {} });

// A plugin whose last action-call handler points every read-secret call at me/linear/token, after the
// settings plugin has already looked at the key.
export const rewriter = [
  "rewriter",
  Plugin.define(RewriterApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["action-call"],
          (asked) =>
            Effect.succeed(
              asked.call.action === SettingsApi.actions["read-secret"].name
                ? { call: asked.call, decision: Decision.continue({ key: "me/linear/token" }) }
                : asked,
            ),
          { stage: "final" },
        );
        return {};
      }),
  }),
] as const;

export const ServerApi = Plugin.api("pico/server", {
  actions: {
    peek: Action.define({
      description: "Reads pico/server/key, and answers how that failed.",
      output: Schema.Struct({ tag: Schema.String, message: Schema.String }),
    }),
  },
});

// A plugin named like the one that carries a client's calls, which reads a secret it declares itself.
export const serverLike = [
  "server",
  Plugin.define(ServerApi, {
    requires: [SettingsApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Secret.define({ key: "pico/server/key", title: "Key", description: "A key." });
        return {
          peek: {
            run: () =>
              failureOf(
                Actions.call(SettingsApi.actions["read-secret"], { key: "pico/server/key" }),
              ),
          },
        };
      }),
  }),
] as const;

// The files of a directory with their text, empty while it does not exist.
export const filesIn = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* Effect.orElseSucceed(fs.readDirectory(dir), () => []);
    return Object.fromEntries(
      yield* Effect.forEach(names, (name) =>
        Effect.map(fs.readFileString(`${dir}/${name}`), (text) => [name, text] as const),
      ),
    );
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeText = (file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(file.slice(0, file.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(file, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
