// A command that a daemon started goes on after the daemon and its home are gone.
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { Locator, Page } from "playwright";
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

const deleteSessions = (home: string, problems: Array<string>) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    const noted = <A>(what: string, effect: Effect.Effect<A>) =>
      Effect.tap(Effect.exit(effect), (exit) =>
        exit._tag === "Failure"
          ? Effect.sync(
              () => void problems.push(`${what}: ${Cause.pretty(exit.cause).split("\n")[0]}`),
            )
          : Effect.void,
      );
    const sessions = (yield* script("pico/transcript/list", {})) as ReadonlyArray<{
      readonly id: string;
    }>;
    for (const { id } of sessions) {
      const listed = yield* noted("pico/jobs/list", script("pico/jobs/list", { session: id }));
      const jobs =
        listed._tag === "Success"
          ? (
              listed.value as {
                readonly jobs: ReadonlyArray<{ readonly id: string; readonly state: string }>;
              }
            ).jobs
          : [];
      for (const job of jobs)
        if (job.state === "running")
          yield* noted(
            "pico/jobs/cancel",
            script("pico/jobs/cancel", { job: job.id, session: id }),
          );
      yield* noted("pico/loop/delete", script("pico/loop/delete", { session: id }));
    }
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
    const problems: Array<string> = [];
    const asked = yield* Effect.timeoutOption(
      Effect.exit(deleteSessions(home.home, problems)),
      "60 seconds",
    );
    if (Option.isSome(asked) && asked.value._tag === "Failure")
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.exit(startDaemon(home));
          yield* Effect.exit(deleteSessions(home.home, problems));
          yield* gone(home.home, 1200);
        }),
      );
    else yield* gone(home.home, 1200);
    const left = yield* supervisorsOf(home.home);
    if (left.length > 0)
      return yield* Effect.die(
        `commands of the test are still running: ${left.join("; ")}; asking pico failed in: ${problems.join("; ") || "nothing"}`,
      );
  });

const homes = new Set<Home>();

export const endingCommands = (home: Home) =>
  Effect.andThen(
    Effect.sync(() => void homes.add(home)),
    Effect.addFinalizer(() =>
      Effect.andThen(
        ended(home),
        Effect.sync(() => void homes.delete(home)),
      ),
    ),
  );

// The runner cuts the finalizer of a test that timed out short, and its home is still there for this.
export const EndedCommands = Layer.effectDiscard(
  Effect.addFinalizer(() => Effect.forEach([...homes], ended, { discard: true })),
);

// The Stop button of the tray row whose button is named `title`.
export const stopOf = (page: Page, tray: Locator, title: string) =>
  tray
    .getByTestId("jobs-ui/job")
    .filter({ has: page.getByRole("button", { name: title }) })
    .getByRole("button", { name: "Stop", exact: true });
