import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { dataDir } from "@usepico/daemon/user-plugins";
import { DevicesApi } from "@usepico/devices/api";
import { connect, readEndpoint } from "@usepico/server/client";
import { launcherStatus } from "../lifecycle/launcher.ts";
import { ExitCode, failWith, targetOf } from "../lifecycle/target.ts";
import { pairingLines } from "./text.ts";

const { offer } = DevicesApi.actions;

const offered = (home: string) =>
  Effect.gen(function* () {
    const client = yield* Effect.flatMap(readEndpoint(dataDir(home, "@usepico/server")), connect);
    const outcome = yield* client.call(offer.name, {});
    if (outcome._tag === "Failure") return yield* failWith(ExitCode.failure, outcome.message);
    return yield* Schema.decodeUnknownEffect(offer.output)(outcome.output);
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      NotRunning: (error) => failWith(ExitCode.failure, error.message),
      Disconnected: (error) => failWith(ExitCode.failure, error.message),
      SchemaError: (error) =>
        failWith(
          ExitCode.failure,
          `${offer.name} answered what pico does not read: ${error.message}`,
        ),
    }),
  );

export const pair = (home: string) =>
  Effect.gen(function* () {
    const target = yield* targetOf(home, "pair");
    if ((yield* launcherStatus(target)).launcher === null)
      return yield* failWith(
        ExitCode.notRunning,
        `pico is not running for ${home}; start it with \`pico start\``,
      );
    const link = yield* offered(home);
    yield* Console.log(pairingLines(link, yield* Clock.currentTimeMillis).join("\n"));
  });
