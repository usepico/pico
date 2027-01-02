import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { readCurrent } from "@usepico/page-build";
import { restrictedReason } from "./restricted.ts";

// A row's name is null for a user plugin that did not load, and a loaded user plugin has the name it
// gives itself, so only one of pico's own has a name that its package spells.
const isOwn = (pkg: string, name: string | null) =>
  name !== null && name.startsWith("pico/") && pkg === `@usepico/${name.slice("pico/".length)}`;

// The plugins that a problem turned off when the daemon with this pid started, or none when the last
// start was another daemon's.
export const pluginsOff = (home: string, pid: number) =>
  Effect.map(readCurrent(home), (current) =>
    Option.isSome(current) && current.value.pid === pid
      ? current.value.plugins.flatMap(({ package: pkg, name, status }) =>
          status._tag === "Off" && status.problem
            ? [
                {
                  package: pkg,
                  reason:
                    status.restricted && current.value.restricted !== null
                      ? restrictedReason(current.value.restricted)
                      : status.reason,
                  own: isOwn(pkg, name),
                },
              ]
            : [],
        )
      : [],
  );
