// Ends the commands a test left running, through pico, before the test's daemon stops: a command that a
// daemon started goes on after the daemon and its home are gone.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

const gone = (home: string, tries: number) =>
  Effect.gen(function* () {
    for (let each = 0; each < tries; each++) {
      if ((yield* supervisorsOf(home)).length === 0) return;
      yield* Effect.sleep("100 millis");
    }
  });

const ended = (home: Home) =>
  Effect.gen(function* () {
    if ((yield* supervisorsOf(home.home)).length === 0) return;
    const asked = yield* Effect.timeoutOption(Effect.exit(deleteSessions(home.home)), "60 seconds");
    if (Option.isSome(asked) && asked.value._tag === "Failure")
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.exit(startDaemon(home));
          yield* Effect.exit(deleteSessions(home.home));
          yield* gone(home.home, 1200);
        }),
      );
    else yield* gone(home.home, 1200);
    const left = yield* supervisorsOf(home.home);
    if (left.length > 0)
      return yield* Effect.die(`commands of the test are still running: ${left.join("; ")}`);
  });

const homes = new Set<Home>();

// A test that ends the commands of its home when its scope closes, and a layer that ends those of every
// home still left when the file's tests are over, which also covers a test that the runner interrupted
// while its scope closed.
export const endingCommands = (home: Home) =>
  Effect.andThen(
    Effect.sync(() => void homes.add(home)),
    Effect.addFinalizer(() => Effect.ignore(Effect.exit(ended(home)))),
  );

export const EndedCommands = Layer.effectDiscard(
  Effect.addFinalizer(() => Effect.forEach([...homes], ended, { discard: true })),
);
