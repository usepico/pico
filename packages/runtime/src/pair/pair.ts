import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DaemonApi } from "@usepico/daemon/api";
import { dataDir } from "@usepico/daemon/user-plugins";
import { DevicesApi, RelayUrl } from "@usepico/devices/api";
import { SettingsApi } from "@usepico/settings/api";
import { connect, readEndpoint } from "@usepico/server/client";
import { launcherStatus } from "../lifecycle/launcher.ts";
import { restart } from "../lifecycle/restart.ts";
import { ExitCode, failWith, targetOf } from "../lifecycle/target.ts";
import { pairingLines } from "./text.ts";

const { offer } = DevicesApi.actions;
const { switch: switchPlugins, switches } = DaemonApi.actions;
const { get, save } = SettingsApi.actions;

const relayPackage = "@usepico/relay";
const urlKey = "pico/relay/url";

const called = <A, I>(
  home: string,
  action: { readonly name: string; readonly output: Schema.Codec<A, I> },
  input: Schema.Json,
) =>
  Effect.gen(function* () {
    const client = yield* Effect.flatMap(readEndpoint(dataDir(home, "@usepico/server")), connect);
    const outcome = yield* client.call(action.name, input);
    if (outcome._tag === "Failure") return yield* failWith(ExitCode.failure, outcome.message);
    return yield* Schema.decodeUnknownEffect(action.output)(outcome.output);
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      NotRunning: (error) => failWith(ExitCode.failure, error.message),
      Disconnected: (error) => failWith(ExitCode.failure, error.message),
      SchemaError: (error) =>
        failWith(
          ExitCode.failure,
          `${action.name} answered what pico does not read: ${error.message}`,
        ),
    }),
  );

const offered = (home: string) => called(home, offer, {});

const addressOf = (text: string) =>
  Schema.decodeEffect(RelayUrl)(text).pipe(
    Effect.catchTag("SchemaError", () =>
      failWith(
        ExitCode.usage,
        `--relay takes the relay's address: wss:// and a host, such as wss://relay.example, or ws:// and a host on this machine, such as ws://127.0.0.1:8787, with nothing after it; got "${text}"`,
      ),
    ),
  );

const turnedOn = (home: string) =>
  Effect.gen(function* () {
    const answer = yield* called(home, switches, {});
    if (answer._tag === "Unreadable") return yield* failWith(ExitCode.failure, answer.message);
    const row = answer.plugins.find((plugin) => plugin.package === relayPackage);
    if (row === undefined)
      return yield* failWith(ExitCode.failure, `this pico has no ${relayPackage} plugin`);
    if (!row.enabled) {
      const switched = yield* called(home, switchPlugins, { [relayPackage]: true });
      if (switched._tag === "Refused") return yield* failWith(ExitCode.failure, switched.message);
    }
    return row.enabledAtStart;
  });

const saved = (home: string, address: string) =>
  Effect.gen(function* () {
    const before = yield* called(home, get, { key: urlKey });
    if (before === address) return;
    const answer = yield* called(home, save, { set: { [urlKey]: address }, reset: [] });
    if (answer._tag === "Refused")
      return yield* failWith(
        ExitCode.failure,
        ...answer.problems.map((problem) => `${problem.key}: ${problem.message}`),
      );
    if (typeof before === "string")
      yield* Console.error(
        `pico: phones paired through ${before} hold that address and have to pair again`,
      );
  });

export const pair = (home: string, relay: Option.Option<string>) =>
  Effect.gen(function* () {
    const address = yield* Option.match(relay, {
      onNone: () => Effect.succeedNone,
      onSome: (text) => Effect.asSome(addressOf(text)),
    });
    const target = yield* targetOf(home, "pair");
    if ((yield* launcherStatus(target)).launcher === null)
      return yield* failWith(
        ExitCode.notRunning,
        `pico is not running for ${home}; start it with \`pico start\``,
      );
    if (Option.isSome(address)) {
      if (!(yield* turnedOn(home))) {
        yield* Console.error(
          "pico: restarting pico to turn on pico/relay; work running in pico ends",
        );
        yield* restart(target, { progress: "stderr" });
      }
      yield* saved(home, address.value);
    }
    const link = yield* offered(home);
    yield* Console.log(pairingLines(link, yield* Clock.currentTimeMillis).join("\n"));
  });
