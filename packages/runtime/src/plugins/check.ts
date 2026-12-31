import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { ExitCode, reason } from "@usepico/daemon/exit-code";
import { checkUserPlugins } from "@usepico/daemon/user-plugins";
import { pluginsOffText } from "@usepico/daemon/plugins-off-text";
import { release, versionOf } from "../release.ts";
import { ExitWith } from "../lifecycle/target.ts";
import { exitsOnInterrupt } from "../interrupted.ts";

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const passed = (typed: number, paged: number) =>
  paged === 0
    ? `${plural(typed, "plugin")} pass${typed === 1 ? "es" : ""} the type check`
    : paged === typed
      ? `${plural(typed, "plugin")} pass${typed === 1 ? "es" : ""} the type check and the page build`
      : `${plural(typed, "plugin")} pass${typed === 1 ? "es" : ""} the type check, and ${paged} of them the page build`;

// A BadConfig leaves with the code a start leaves with, through the teardown of main.ts.
const said = (cause: Cause.Cause<unknown>) => {
  const failure = Cause.squash(cause);
  return failure instanceof ExitWith || Cause.hasInterruptsOnly(cause)
    ? Effect.void
    : Console.error(`usepico: ${reason(failure)}`);
};

export const check = (home: string) =>
  Effect.gen(function* () {
    const { typed, paged, off } = yield* checkUserPlugins({
      home,
      release,
      version: yield* versionOf(release),
    });
    if (off.length > 0) {
      yield* Console.log(
        pluginsOffText(off, (count) =>
          count === 1 ? "1 plugin would be off:" : `${count} plugins would be off:`,
        ),
      );
      return yield* new ExitWith({ code: ExitCode.failure });
    }
    yield* Console.log(
      typed === 0
        ? "nothing to check: no plugin in user/plugins/ is on"
        : `${passed(typed, paged)}. pico did not run ${typed === 1 ? "it" : "them"}; run \`usepico restart\` to load ${typed === 1 ? "it" : "them"}.`,
    );
  }).pipe(Effect.onError(said), exitsOnInterrupt);
