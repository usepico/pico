import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { launchUp, startHint, upText } from "./daemon-up.ts";
import { home } from "./home.ts";
import { parsedPicoToml } from "./pico-toml-check.ts";
import { print } from "./stdout.ts";
import { requestRestart } from "./supervisor-client.ts";

export const restartCommand = Command.make(
  "restart",
  {},
  Effect.fnUntraced(function* () {
    const dir = yield* home;
    yield* parsedPicoToml(dir);
    const { launch } = yield* requestRestart(dir).pipe(Effect.mapError(startHint));
    yield* print(yield* upText(yield* launchUp(dir, launch)));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Check that pico.toml parses, have the supervisor restart the daemon, wait until it is up, and print the plugins it turned off.",
  ),
);
