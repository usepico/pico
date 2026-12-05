import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { launchUp, startHint, upText } from "./daemon-up.ts";
import type { Unavailable } from "./exit-code.ts";
import { home } from "./home.ts";
import { jobOf } from "./launchctl.ts";
import { parsedPicoToml } from "./pico-toml-check.ts";
import { loginItemOf, startedLines } from "./start-command.ts";
import { print } from "./stdout.ts";
import { requestRestart } from "./supervisor-client.ts";

const startedInstead = (dir: string, unanswered: Unavailable) =>
  Effect.gen(function* () {
    if (process.platform !== "darwin") return yield* startHint(unanswered);
    const agent = yield* loginItemOf(dir);
    const job = yield* jobOf(agent.service);
    if (job._tag === "Loaded") return yield* startHint(unanswered);
    return [
      "started the daemon the way start does: no supervisor answered and no login item was loaded",
      ...(yield* startedLines(dir, agent, job)),
    ];
  });

export const restartCommand = Command.make(
  "restart",
  {},
  Effect.fnUntraced(function* () {
    const dir = yield* home;
    yield* parsedPicoToml(dir);
    const restarting = yield* Effect.result(requestRestart(dir));
    const lines =
      restarting._tag === "Success"
        ? [yield* upText(yield* launchUp(dir, restarting.success.launch))]
        : yield* startedInstead(dir, restarting.failure);
    yield* print(lines.join("\n"));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Check that pico.toml parses, have the supervisor restart the daemon, wait until it is up, and print the plugins it turned off. On macOS, do what start does when no supervisor answers and no login item is loaded.",
  ),
);
