import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { built, homeWith, processesOf } from "../../test/lifecycle-process.ts";

const commandOf = (pid: number) =>
  Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(pid)]).stdout.toString();

const firstLine = async (stream: ReadableStream<Uint8Array>) => {
  let text = "";
  for await (const chunk of stream) {
    text += new TextDecoder().decode(chunk);
    if (text.includes("\n")) return text.trim();
  }
  throw new Error("the owner ended without printing its pids");
};

it.live(
  "the launcher and the daemon that a test process started are gone within 10 s of that process being killed",
  () =>
    Effect.gen(function* () {
      const owner = Bun.spawn(
        [process.execPath, `${import.meta.dirname}/../../test/leak-owner.ts`],
        {
          stdout: "pipe",
          stderr: "inherit",
        },
      );
      const line = yield* Effect.promise(() => firstLine(owner.stdout)).pipe(
        Effect.timeout("60 seconds"),
        Effect.onError(() => Effect.sync(() => owner.kill("SIGKILL"))),
      );
      const [launcher, daemon, home] = line.split(" ") as [string, string, string];
      const left = () => [launcher, daemon].filter((pid) => commandOf(Number(pid)).includes(home));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const pid of left()) process.kill(Number(pid), "SIGKILL");
        }),
      );
      expect(left()).toEqual([launcher, daemon]);
      owner.kill("SIGKILL");
      yield* Effect.promise(() => owner.exited);
      for (let tries = 0; tries < 100 && left().length > 0; tries++)
        yield* Effect.sleep("100 millis");
      expect(left()).toEqual([]);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "nothing of a home is left once the scope of a test that started pico ends, while the test process runs on",
  () =>
    Effect.gen(function* () {
      const home = yield* Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        expect((yield* run(["start"])).code).toBe(0);
        expect(processesOf(home)).not.toEqual([]);
        return home;
      }).pipe(Effect.scoped);
      expect(processesOf(home)).toEqual([]);
    }),
  90_000,
);
