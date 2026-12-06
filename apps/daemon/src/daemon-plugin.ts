import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type BadConfig, parsedToml, picoTomlText } from "@pico/host/api";
import { Action, ActionFailed, Plugin } from "@pico/plugin-api";
import { requestRestart, SupervisorStatus, supervisorStatus } from "@pico/protocol";

const DaemonStatus = Schema.Union([
  Schema.TaggedStruct("Supervised", { status: SupervisorStatus }),
  Schema.TaggedStruct("Unsupervised", {
    reason: Schema.Literals(["NoAnswer", "Stopping"]),
    message: Schema.String,
  }),
]);

export const Daemon = Plugin.api("pico/daemon", {
  actions: {
    status: Action.query({
      description:
        "Answer the supervisor's status of this daemon, or why no supervisor answers on its home.",
      expose: "never",
      output: DaemonStatus,
    }),
    restart: Action.command({
      description:
        "Check that pico.toml holds what boot accepts, then have the supervisor restart the daemon. Answers the launch the supervisor starts once it has taken the restart.",
      expose: "never",
      output: Schema.Struct({ launch: Schema.Int }),
    }),
  },
});

const notRestarted = (why: string) => ActionFailed.failed(`pico was not restarted: ${why}`);

const fixFirst = "Fix pico.toml, then restart pico again.";

const sourceLine = (text: string, { at }: BadConfig) =>
  at === undefined ? [] : [`  ${at.line} | ${text.split(/\r?\n/u)[at.line - 1] ?? ""}`];

const checkedPicoToml = (home: string) =>
  Effect.gen(function* () {
    const file = (yield* Path.Path).join(home, "user", "pico.toml");
    const text = yield* picoTomlText(file).pipe(
      Effect.mapError((error) =>
        notRestarted(`cannot read ${file}: ${error.message}\n${fixFirst}`),
      ),
    );
    const parsed = parsedToml(file, text);
    if (Result.isFailure(parsed))
      return yield* notRestarted(
        [parsed.failure.message, ...sourceLine(text, parsed.failure), fixFirst].join("\n"),
      );
  });

export const daemonPlugin = (
  home: string,
  platform: Context.Context<FileSystem.FileSystem | Path.Path>,
) =>
  Plugin.define(Daemon, {
    setup: () =>
      Effect.succeed({
        status: {
          run: () =>
            supervisorStatus(home).pipe(
              Effect.map((status) => ({ _tag: "Supervised" as const, status })),
              Effect.catchTag("NoSupervisor", ({ reason, message }) =>
                Effect.succeed({ _tag: "Unsupervised" as const, reason, message }),
              ),
              Effect.provideContext(platform),
            ),
        },
        restart: {
          run: () =>
            Effect.gen(function* () {
              yield* checkedPicoToml(home);
              const { launch } = yield* requestRestart(home).pipe(
                Effect.mapError(({ message }) => notRestarted(message)),
              );
              return { launch };
            }).pipe(Effect.provideContext(platform)),
        },
      }),
  });
