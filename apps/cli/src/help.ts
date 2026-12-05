import * as CliOutput from "effect/cli/CliOutput";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { exitCodes } from "./exit-code.ts";

const exitCodeSection = [
  "",
  "EXIT CODES",
  ...exitCodes.map(([code, meaning]) => `  ${String(code).padEnd(5)}${meaning}`),
].join("\n");

export const helpPresenter = CliOutput.layerPresenter({
  present: (event) => {
    const formatter = CliOutput.defaultFormatter();
    switch (event._tag) {
      case "Help":
        return Console.log(
          formatter.formatHelpDoc(event.helpDoc) +
            (event.commandPath.length === 1 ? `\n${exitCodeSection}` : ""),
        );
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
});
