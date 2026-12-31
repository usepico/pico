import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";

export class ExitWith extends Data.TaggedError("ExitWith")<{ readonly code: number }> {}

export const ExitCode = { failure: 1, notRunning: 3, usage: 64 } as const;

export interface Target {
  readonly home: string;
  readonly launcher: string;
}

export const launcherVariable = "PICO_LAUNCHER";

export const failWith = (code: number, ...lines: ReadonlyArray<string>) =>
  Effect.andThen(
    Effect.forEach(lines, (line) => Console.error(`usepico: ${line}`), { discard: true }),
    Effect.fail(new ExitWith({ code })),
  );

const variable = (name: string) => Effect.orDie(Config.withDefault(Config.String(name), ""));

export const targetOf = (home: string, command: string) =>
  Effect.gen(function* () {
    const launcher = yield* variable(launcherVariable);
    if (launcher === "")
      return yield* failWith(
        ExitCode.usage,
        `${command} needs the path to pico-launcher in ${launcherVariable}; run it as \`usepico ${command}\`, which sets ${launcherVariable} to the pico-launcher beside it`,
      );
    return { home, launcher } satisfies Target;
  });
