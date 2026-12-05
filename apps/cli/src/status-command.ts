import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { startHint } from "./daemon-up.ts";
import { home } from "./home.ts";
import { launchAgentOf } from "./launch-agent.ts";
import { jobOf } from "./launchctl.ts";
import { print } from "./stdout.ts";
import { supervisorStatus } from "./supervisor-client.ts";
import { statusLines } from "./supervisor-status.ts";

const loginItemText = (dir: string) =>
  Effect.gen(function* () {
    if (process.platform !== "darwin") return `not supported on ${process.platform}`;
    const agent = yield* launchAgentOf(dir);
    const job = yield* jobOf(agent.service);
    if (job._tag === "NotLoaded") return `not loaded (${agent.label})`;
    return Option.match(job.pid, {
      onNone: () => `loaded, not running (${agent.label})`,
      onSome: (pid) => `loaded, launchd runs pid ${pid} (${agent.label})`,
    });
  }).pipe(Effect.catch((error) => Effect.succeed(`unknown: ${error.message}`)));

export const statusCommand = Command.make(
  "status",
  {},
  Effect.fnUntraced(function* () {
    const dir = yield* home;
    const found = [`home: ${dir}`, `login item: ${yield* loginItemText(dir)}`];
    const status = yield* supervisorStatus(dir).pipe(
      Effect.catchTag("Unavailable", (error) =>
        Effect.andThen(print(found.join("\n")), Effect.fail(startHint(error))),
      ),
    );
    yield* print([...found, ...statusLines(status)].join("\n"));
  }),
).pipe(
  Command.withDescription(
    "Print whether the login item is loaded, whether the supervisor runs, and the daemon's state, with the stderr of its last failed launch.",
  ),
);
