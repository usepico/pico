// Ends the commands a test left running, through pico, before the test's daemon stops: a command that a
// daemon started goes on after the daemon and its home are gone.
import * as Effect from "effect/Effect";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

type Home = Effect.Success<ReturnType<typeof picoHomeWith>>;

const supervisorsOf = (home: string) =>
  Effect.promise(async () => {
    const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "pid=,args="], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const text = await new Response(ps.stdout).text();
    await ps.exited;
    return text.split("\n").filter((line) => line.includes(`${home}/data/@usepico/shell/`));
  });

const deleteSessions = (home: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    const sessions = (yield* script("pico/transcript/list", {})) as ReadonlyArray<{
      readonly id: string;
    }>;
    for (const { id } of sessions) yield* script("pico/loop/delete", { session: id });
  });

const gone = (home: string) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 200; tries++) {
      if ((yield* supervisorsOf(home)).length === 0) return true;
      yield* Effect.sleep("100 millis");
    }
    return false;
  });

export const endingCommands = (home: Home) =>
  Effect.addFinalizer(() =>
    Effect.gen(function* () {
      if ((yield* supervisorsOf(home.home)).length === 0) return;
      yield* Effect.timeoutOption(Effect.exit(deleteSessions(home.home)), "10 seconds");
      if (yield* gone(home.home)) return;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* startDaemon(home);
          yield* Effect.exit(deleteSessions(home.home));
          yield* gone(home.home);
        }),
      );
      const left = yield* supervisorsOf(home.home);
      if (left.length > 0)
        return yield* Effect.die(`commands of the test are still running: ${left.join("; ")}`);
    }),
  );
