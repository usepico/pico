import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { refuseBadConfig } from "../lifecycle/config.ts";
import { lifecycle } from "../lifecycle/commands.ts";
import { type LauncherStatus, launcherStatus } from "../lifecycle/launcher.ts";
import { inOwnGroup } from "../lifecycle/restart.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import { type Built, builtFrom } from "./checkout.ts";
import { download } from "./download.ts";
import { updateLock } from "./lock.ts";
import { confirmRunning } from "./ran.ts";
import { alreadyAt, staged } from "./stage.ts";
import { apply, settle, startable } from "./swap.ts";
import { compareVersions, readPointer, sourceOf, versionPattern } from "./source.ts";

const installed = (target: Target, built: Built) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* updateLock(target.home);
      const { release, version } = built;
      const status = yield* launcherStatus(target);
      const already = alreadyAt(version, status);
      if (already !== undefined) return yield* Console.log(already);
      const old = status.running ?? status.current ?? "none";
      if (status.launcher !== null)
        yield* refuseBadConfig(target, { verb: "updated", staged: release });
      yield* staged(target, release);
      if (status.launcher === null)
        return yield* Console.log(
          `pico is not running for ${target.home}; the next \`usepico start\` runs ${version} (now ${old})`,
        );
      yield* lifecycle.restart.run(target);
      yield* confirmRunning(target, version);
      yield* Console.log(`pico updated to ${version} (from ${old})`);
    }),
  );

const fromCheckout = (target: Target, checkout: string) =>
  Effect.scoped(
    Effect.flatMap(builtFrom(checkout, target.home), (built) => installed(target, built)),
  );

const next = (running: LauncherStatus["launcher"], version: string) =>
  running === null
    ? `run \`usepico update\` so that the next \`usepico start\` runs ${version}`
    : `run \`usepico update\` to restart pico onto ${version}`;

// Reads the pointer, downloads what this home lacks, and hands the rest to a helper in its own process group, with the
// version it checked. The update lock is held until the helper starts, and the helper takes it again.
const fromPointer = (target: Target, downloadOnly: boolean) =>
  Effect.gen(function* () {
    const source = yield* sourceOf;
    const version = yield* readPointer(source);
    const restart = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* updateLock(target.home);
        yield* settle(target);
        const status = yield* launcherStatus(target);
        const already = alreadyAt(version, status);
        if (already !== undefined) return yield* Effect.as(Console.log(already), false);
        const old = status.running ?? status.current;
        if (
          old !== null &&
          versionPattern.test(old) &&
          versionPattern.test(version) &&
          compareVersions(version, old) < 0
        )
          return yield* Effect.as(
            Console.log(`pico is at ${old}, which is newer than ${version}; nothing changed`),
            false,
          );
        if (startable(status, version)) {
          if (status.launcher === null)
            return yield* Effect.as(
              Console.log(
                `pico is not running for ${target.home}; the next \`usepico start\` runs ${version}`,
              ),
              false,
            );
          if (downloadOnly) {
            yield* Console.log(`pico ${version} is already staged`);
            yield* Console.log(next(status.launcher, version));
            return false;
          }
        } else {
          yield* download(target, source, version, old ?? undefined);
          if (downloadOnly) {
            yield* Console.log(next(status.launcher, version));
            return false;
          }
        }
        return true;
      }),
    );
    if (restart) yield* inOwnGroup(target, "update", "stdout", version);
  });

// The part of `usepico update` that changes the home. It runs in the helper, which holds the update lock.
const applied = (target: Target, version: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* updateLock(target.home);
      yield* settle(target);
      yield* apply(target, version);
    }),
  );

export const update = (
  target: Target,
  options: {
    readonly checkout: Option.Option<string>;
    readonly download: boolean;
    readonly handedOver: Option.Option<string>;
  },
) => {
  if (Option.isSome(options.handedOver)) return applied(target, options.handedOver.value);
  if (options.download && Option.isSome(options.checkout))
    return failWith(
      ExitCode.usage,
      "--download does not go with --checkout, which builds the version itself",
    );
  return Option.match(options.checkout, {
    onNone: () => fromPointer(target, options.download),
    onSome: (checkout) => fromCheckout(target, checkout),
  });
};
