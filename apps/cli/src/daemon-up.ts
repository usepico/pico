import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { answered } from "./call-command.ts";
import { CommandFailed, Unavailable } from "./exit-code.ts";
import { hostApi } from "./host-api.ts";
import { offPluginsLines } from "./plugins-text.ts";
import { type Job, runningPid } from "./launchctl.ts";
import {
  type NoSupervisor,
  supervisorAnswer,
  type SupervisorStatus,
  type SupervisorToken,
} from "@pico/protocol";
import { durationText } from "./duration-text.ts";
import { statusLines } from "./status-lines.ts";

const poll = "100 millis";
const listWithin = 5000;

type Up = Extract<SupervisorStatus, { readonly state: "up" }>;

const failedLaunch = (status: SupervisorStatus, launch: number) =>
  (status.state === "backoff" || status.state === "stopped") &&
  status.lastFailure !== null &&
  status.lastFailure.launch >= launch;

const notUp = (headline: string, status: SupervisorStatus) =>
  new CommandFailed({
    message: [headline, ...statusLines(status).map((line) => `  ${line}`)].join("\n"),
  });

export const unavailable = ({ message }: NoSupervisor) => new Unavailable({ message });

export const withNextStep = (unanswered: NoSupervisor, job: Job | undefined) => {
  if (job === undefined || unanswered.reason === "Stopping") return unavailable(unanswered);
  const pid = runningPid(job);
  return new Unavailable({
    message:
      pid === undefined
        ? `${unanswered.message}; start it with pico-agent daemon start`
        : `${unanswered.message}; launchd runs pid ${pid} for the login item: replace it with pico-agent daemon stop, then pico-agent daemon start`,
  });
};

export const launchUp = (
  home: string,
  restarted?: { readonly token: SupervisorToken; readonly launch: number },
) =>
  Effect.gen(function* () {
    let awaited = restarted;
    while (true) {
      const { token, status } = yield* supervisorAnswer(home).pipe(Effect.mapError(unavailable));
      if (awaited?.token !== token) awaited = { token, launch: status.launch };
      if (status.state === "up" && status.launch >= awaited.launch) return status;
      if (failedLaunch(status, awaited.launch))
        return yield* notUp(`the daemon of launch ${awaited.launch} did not start:`, status);
      yield* Effect.sleep(poll);
    }
  });

const pluginsList = (status: Up, action: string) =>
  answered({ action, input: {} }).pipe(
    Effect.timeoutOrElse({
      duration: listWithin,
      orElse: () =>
        Effect.fail(
          new Unavailable({
            message: `the daemon did not answer plugins_list within ${durationText(listWithin)}: the supervisor reports it up at ${status.url}, pid ${status.pid}; restart it with pico-agent daemon restart`,
          }),
        ),
    }),
  );

export const upText = (status: Up) =>
  Effect.gen(function* () {
    const { Plugins } = yield* hostApi;
    const output = yield* pluginsList(status, Plugins.actions.list.name);
    const list = yield* Effect.orDie(
      Schema.decodeUnknownEffect(Plugins.actions.list.output)(output),
    );
    return [`the daemon is up: pid ${status.pid}, ${status.url}`, ...offPluginsLines(list)].join(
      "\n",
    );
  });
