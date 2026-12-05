import * as CliOutput from "effect/cli/CliOutput";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stdio from "effect/Stdio";
import { exitCodes } from "./exit-code.ts";
import { print } from "./stdout.ts";

const exitCodeSection = [
  "",
  "EXIT CODES",
  ...exitCodes.map(([code, meaning]) => `  ${String(code).padEnd(5)}${meaning}`),
].join("\n");

export const helpPresenter = Layer.effect(CliOutput.Presenter)(
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    return {
      present: (event) => {
        const formatter = CliOutput.defaultFormatter();
        switch (event._tag) {
          case "Help":
            // Presenter.present has no error channel, so a failed write dies with its error.
            return print(
              formatter.formatHelpDoc(event.helpDoc) +
                (event.commandPath.length === 1 ? `\n${exitCodeSection}` : ""),
            ).pipe(Effect.provideService(Stdio.Stdio, stdio), Effect.orDie);
          case "InvalidInvocation":
            return Console.error(
              [
                ...event.errors.map((error) => `pico-agent: ${error.message}`),
                `Run '${event.commandPath.join(" ")} --help' for usage.`,
              ].join("\n"),
            );
          case "Version":
            return Effect.void;
        }
      },
    };
  }),
);
