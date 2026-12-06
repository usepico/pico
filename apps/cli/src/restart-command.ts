import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import { launchUp, upText, withNextStep } from "./daemon-up.ts";
import { home } from "./home.ts";
import { jobOf } from "./launchctl.ts";
import { parsedPicoToml } from "./pico-toml-check.ts";
import { loginItemOf, started } from "./start-command.ts";
import { print } from "./stdout.ts";
import { type NoSupervisor, requestRestart, unavailable } from "./supervisor-client.ts";

const startedInstead = (dir: string, unanswered: NoSupervisor) =>
  Effect.gen(function* () {
    if (process.platform !== "darwin" || unanswered.reason === "Stopping")
      return yield* unavailable(unanswered);
    const agent = yield* loginItemOf(dir);
    const job = yield* jobOf(agent.service);
    if (job._tag === "Loaded") return yield* withNextStep(unanswered, job);
    yield* print(`no login item is loaded for ${dir}, starting it`);
    yield* started(dir, agent, job);
  });

export const restartCommand = Command.make(
  "restart",
  {},
  Effect.fnUntraced(function* () {
    const dir = yield* home;
    yield* parsedPicoToml(dir);
    const restarting = yield* Effect.result(requestRestart(dir));
    if (restarting._tag === "Failure") return yield* startedInstead(dir, restarting.failure);
    yield* print(yield* upText(yield* launchUp(dir, restarting.success.launch)));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Check that pico.toml parses, have the supervisor restart the daemon, wait until it is up, and print the plugins it turned off. On macOS, do what start does when no supervisor answers and no login item is loaded.",
  ),
);
