import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FirstParty, picoHomeWith } from "../test/pico.ts";

const daemonsOn = (home: string) =>
  Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,command="])
    .stdout.toString()
    .split("\n")
    .flatMap((line) => {
      const [pid, ...command] = line.trim().split(/\s+/u);
      return command.join(" ").includes(`--home ${home} daemon`) ? [Number(pid)] : [];
    });

const untilLine = async (stream: ReadableStream<Uint8Array>, line: string) => {
  let text = "";
  for await (const chunk of stream) {
    text += new TextDecoder().decode(chunk);
    if (text.includes(line)) return;
  }
  throw new Error(`the owner ended without printing ${line.trim()}`);
};

layer(FirstParty.firstOpen, { excludeTestServices: true, timeout: "2 minutes" })(
  "a daemon that a test process started",
  (it) => {
    it.effect(
      "is gone within 10 s of the test process being killed",
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith();
          const env = yield* Schema.encodeEffect(
            Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
          )(home.env).pipe(Effect.orDie);
          const owner = yield* Effect.acquireRelease(
            Effect.sync(() =>
              Bun.spawn(
                [
                  process.execPath,
                  `${import.meta.dirname}/../test/leak-daemon.ts`,
                  home.release,
                  home.home,
                  env,
                ],
                { stdout: "pipe", stderr: "inherit" },
              ),
            ),
            (owner) =>
              Effect.gen(function* () {
                if (owner.exitCode === null) owner.kill("SIGKILL");
                yield* Effect.promise(() => owner.exited);
                for (const pid of daemonsOn(home.home)) process.kill(pid, "SIGKILL");
              }),
          );
          yield* Effect.promise(() => untilLine(owner.stdout, "ready\n")).pipe(
            Effect.timeout("45 seconds"),
          );
          expect(daemonsOn(home.home)).toHaveLength(1);
          owner.kill("SIGKILL");
          yield* Effect.promise(() => owner.exited);
          for (let waited = 0; waited < 10_000 && daemonsOn(home.home).length > 0; waited += 250)
            yield* Effect.sleep("250 millis");
          expect(daemonsOn(home.home)).toEqual([]);
        }).pipe(Effect.scoped),
      90_000,
    );
  },
);
