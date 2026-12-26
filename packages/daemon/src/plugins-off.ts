import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { readCurrent } from "@usepico/page-build";

// The plugins that a problem turned off when the daemon with this pid started, or none when the last
// start was another daemon's.
export const pluginsOff = (home: string, pid: number) =>
  Effect.map(readCurrent(home), (current) =>
    Option.isSome(current) && current.value.pid === pid
      ? current.value.plugins.flatMap(({ package: pkg, status }) =>
          status._tag === "Off" && status.problem ? [{ package: pkg, reason: status.reason }] : [],
        )
      : [],
  );
