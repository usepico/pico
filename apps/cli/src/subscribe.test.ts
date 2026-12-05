import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  agent,
  cliMain,
  daemonOn,
  exists,
  exitedWithin,
  homeWith,
  markerIn,
  ran,
  spawned,
  until,
} from "../test/processes.ts";

describe("pico-agent subscribe", () => {
  it.live(
    "prints each item as one line of compact JSON in order and exits 0 when the stream ends, and exits 1 with <code>: <message> when it fails or the daemon interrupts it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        expect(
          yield* ran(home.root, [
            "subscribe",
            "smoke_ticks",
            '{"label":"five","count":5}',
            "--home",
            home.home,
          ]),
        ).toStrictEqual({ code: 0, stdout: "0\n1\n2\n3\n4\n", stderr: "" });
        expect(
          yield* ran(home.root, ["subscribe", "smoke_tiks", "{}", "--home", home.home]),
        ).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: "invalid: unknown action smoke_tiks; closest: smoke_ticks\n",
        });
        expect(
          yield* ran(home.root, [
            "subscribe",
            "smoke_interrupted",
            '{"count":2}',
            "--home",
            home.home,
          ]),
        ).toStrictEqual({
          code: 1,
          stdout: "0\n1\n",
          stderr: "interrupted: the daemon interrupted the stream\n",
        });
      }),
    60_000,
  );

  it.live("reads the input as JSON from stdin when it is -", () =>
    Effect.gen(function* () {
      const home = yield* homeWith();
      yield* daemonOn(home);
      expect(
        yield* ran(
          home.root,
          ["subscribe", "smoke_ticks", "-", "--home", home.home],
          {},
          new TextEncoder().encode('{ "label": "stdin", "count": 3 }\n'),
        ),
      ).toStrictEqual({ code: 0, stdout: "0\n1\n2\n", stderr: "" });
    }),
  );

  it.live(
    "on Ctrl-C ends the subscription, so the daemon runs the handler's finalizer, and exits 130",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const cli = yield* agent(home.root, [
          "subscribe",
          "smoke_ticks",
          '{"label":"interrupted"}',
          "--home",
          home.home,
        ]);
        yield* cli.printed("2\n");
        yield* cli.signal("SIGINT");
        expect(yield* cli.exited).toBe(130);
        expect(cli.stderr()).toBe("");
        yield* until(exists(markerIn(home.home, "ticks-stopped-interrupted")), "the finalizer");
      }),
    60_000,
  );

  it.live(
    "on Ctrl-C exits 130 within 2 s also when the daemon is frozen, and the daemon runs the handler's finalizer once it thaws",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const daemon = yield* daemonOn(home);
        const cli = yield* agent(home.root, [
          "subscribe",
          "smoke_ticks",
          '{"label":"frozen"}',
          "--home",
          home.home,
        ]);
        yield* cli.printed("1\n");
        yield* daemon.signal("SIGSTOP");
        yield* cli.signal("SIGINT");
        const { code, millis } = yield* exitedWithin(cli, yield* Clock.currentTimeMillis);
        expect(code).toBe(130);
        expect(millis).toBeLessThan(2_000);
        expect(cli.stderr()).toBe("");
        yield* daemon.signal("SIGCONT");
        yield* until(exists(markerIn(home.home, "ticks-stopped-frozen")), "the finalizer");
      }),
    60_000,
  );

  it.live(
    "exits 141 without a word when stdout closes, as under | head -1, and the daemon runs the handler's finalizer",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const pipeline = yield* spawned(
          [
            "bash",
            "-c",
            `"$0" --no-install "$1" subscribe smoke_ticks '{"label":"head"}' --home "$2" | head -1; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
            home.home,
          ],
          home.root,
        );
        expect(yield* pipeline.exited).toBe(141);
        expect(pipeline.stdout()).toBe("0\n");
        expect(pipeline.stderr()).toBe("");
        yield* until(exists(markerIn(home.home, "ticks-stopped-head")), "the finalizer");
      }),
    60_000,
  );

  it.live(
    "exits 141 without a word within 2 s when stdout's reader leaves a quiet stream, as under | head -1, and the daemon runs the handler's finalizer",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const pipeline = yield* spawned(
          [
            "bash",
            "-c",
            `"$0" --no-install "$1" subscribe smoke_quiet '{"label":"head"}' --home "$2" | head -1; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
            home.home,
          ],
          home.root,
        );
        yield* pipeline.printed("0\n");
        const { code, millis } = yield* exitedWithin(pipeline, yield* Clock.currentTimeMillis).pipe(
          Effect.timeout("10 seconds"),
        );
        expect(code).toBe(141);
        expect(millis).toBeLessThan(2_000);
        expect(pipeline.stderr()).toBe("");
        yield* until(exists(markerIn(home.home, "quiet-stopped-head")), "the finalizer");
      }),
    60_000,
  );

  it.live(
    "keeps a quiet stream open while stdout's reader stays, and exits 141 once it leaves",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const pipeline = yield* spawned(
          [
            "bash",
            "-c",
            `sh -c 'echo $$ > "$0"; exec "$@"' "$3" "$0" --no-install "$1" subscribe smoke_quiet '{"label":"reader"}' --home "$2" | { head -1; sleep 1; kill -0 "$(cat "$3")" && echo running; }; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
            home.home,
            `${home.root}/agent.pid`,
          ],
          home.root,
        );
        expect(yield* pipeline.exited).toBe(141);
        expect(pipeline.stdout()).toBe("0\nrunning\n");
        expect(pipeline.stderr()).toBe("");
      }),
    60_000,
  );

  it.live(
    "keeps a quiet stream open while stdout is a regular file or /dev/null",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const subscribedInto = (label: string, stdout: string) =>
          spawned(
            [
              "bash",
              "-c",
              `exec "$0" --no-install "$1" subscribe smoke_quiet "$3" --home "$2" > "$4"`,
              process.execPath,
              cliMain,
              home.home,
              `{"label":"${label}"}`,
              stdout,
            ],
            home.root,
          );
        const items = `${home.root}/items`;
        const intoFile = yield* subscribedInto("file", items);
        const intoNull = yield* subscribedInto("null", "/dev/null");
        yield* until(exists(markerIn(home.home, "quiet-started-file")), "the file's stream");
        yield* until(exists(markerIn(home.home, "quiet-started-null")), "/dev/null's stream");
        yield* Effect.sleep("1 second");
        expect(yield* intoFile.running).toBe(true);
        expect(yield* intoNull.running).toBe(true);
        yield* intoFile.signal("SIGINT");
        yield* intoNull.signal("SIGINT");
        expect(yield* intoFile.exited).toBe(130);
        expect(yield* intoNull.exited).toBe(130);
        expect(yield* Effect.promise(() => Bun.file(items).text())).toBe("0\n");
      }),
    60_000,
  );
});
