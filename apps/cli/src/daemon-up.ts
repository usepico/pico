import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { answered } from "./call-command.ts";
import { CommandFailed, Unavailable } from "./exit-code.ts";
import { offPluginsLines, PluginsList } from "./plugins-text.ts";
import { supervisorStatus } from "./supervisor-client.ts";
import { durationText, statusLines, type SupervisorStatus } from "./supervisor-status.ts";

const margin = 5000;
const poll = "100 millis";
const answerWithin = 15_000;
const listWithin = 5000;

type Up = Extract<SupervisorStatus, { readonly state: "up" }>;

const decodedList = Schema.decodeUnknownEffect(PluginsList);

const failedLaunch = (status: SupervisorStatus, launch: number) =>
  (status.state === "backoff" || status.state === "stopped") &&
  status.lastFailure !== null &&
  status.lastFailure.launch >= launch;

const notUp = (headline: string, status: SupervisorStatus) =>
  new CommandFailed({
    message: [headline, ...statusLines(status).map((line) => `  ${line}`)].join("\n"),
  });

export const startHint = (error: Unavailable) =>
  new Unavailable({ message: `${error.message}; start it with pico-agent daemon start` });

export const answeringSupervisor = (home: string, what: string) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + answerWithin;
    while (true) {
      const status = yield* Effect.result(supervisorStatus(home));
      if (status._tag === "Success") return status.success;
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* new CommandFailed({
          message: `${what}, but ${status.failure.message} after ${durationText(answerWithin)}; see ${home}/state/supervisor/launchd.log`,
        });
      yield* Effect.sleep(poll);
    }
  });

export const launchUp = (home: string, launch: number) =>
  Effect.gen(function* () {
    let deadline: number | undefined;
    while (true) {
      const status = yield* supervisorStatus(home);
      const now = yield* Clock.currentTimeMillis;
      const within = status.stopGraceMs + status.readyTimeoutMs + margin;
      deadline ??= now + within;
      if (status.state === "up" && status.launch >= launch) return status;
      if (failedLaunch(status, launch))
        return yield* notUp(`the daemon of launch ${launch} did not start:`, status);
      if (now > deadline)
        return yield* notUp(`the daemon did not come up within ${durationText(within)}:`, status);
      yield* Effect.sleep(poll);
    }
  });

const pluginsList = (status: Up) =>
  answered({ action: "plugins_list", input: {} }).pipe(
    Effect.timeoutOrElse({
      duration: listWithin,
      orElse: () =>
        Effect.fail(
          new Unavailable({
            message: `the daemon is up at ${status.url}, but it did not answer plugins_list within ${durationText(listWithin)}`,
          }),
        ),
    }),
  );

export const upText = (status: Up) =>
  Effect.gen(function* () {
    const list = yield* Effect.orDie(decodedList(yield* pluginsList(status)));
    return [`the daemon is up: pid ${status.pid}, ${status.url}`, ...offPluginsLines(list)].join(
      "\n",
    );
  });
