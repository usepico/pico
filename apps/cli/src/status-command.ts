import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { withNextStep } from "./daemon-up.ts";
import { home } from "./home.ts";
import { launchAgentOf } from "./launch-agent.ts";
import { jobOf } from "./launchctl.ts";
import { print } from "./stdout.ts";
import { supervisorStatus } from "./supervisor-client.ts";
import { statusLines } from "./supervisor-status.ts";

const loginItemState = (dir: string) =>
  Effect.gen(function* () {
    if (process.platform !== "darwin")
      return { text: `not supported on ${process.platform}`, job: undefined };
    const agent = yield* launchAgentOf(dir);
    const job = yield* jobOf(agent.service);
    const text =
      job._tag === "NotLoaded"
        ? `not loaded (${agent.label})`
        : Option.match(job.pid, {
            onNone: () => `loaded, not running (${agent.label})`,
            onSome: (pid) => `loaded, launchd runs pid ${pid} (${agent.label})`,
          });
    return { text, job };
  }).pipe(
    Effect.catch((error) => Effect.succeed({ text: `unknown: ${error.message}`, job: undefined })),
  );

export const statusCommand = Command.make(
  "status",
  {},
  Effect.fnUntraced(function* () {
    const dir = yield* home;
    const loginItem = yield* loginItemState(dir);
    const found = [`home: ${dir}`, `login item: ${loginItem.text}`];
    const status = yield* supervisorStatus(dir).pipe(
      Effect.catchTag("NoSupervisor", (error) =>
        Effect.andThen(print(found.join("\n")), Effect.fail(withNextStep(error, loginItem.job))),
      ),
    );
    yield* print([...found, ...statusLines(status)].join("\n"));
  }),
).pipe(
  Command.withDescription(
    "Print whether the login item is loaded, whether the supervisor runs, and the daemon's state, with the stderr of its last failed launch.",
  ),
);
