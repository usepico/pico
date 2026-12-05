import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  agent,
  cliMain,
  daemonOn,
  exists,
  homeWith,
  markerIn,
  ran,
  spawned,
  until,
} from "../test/processes.ts";

describe("pico-agent subscribe", () => {
  it.live(
    "prints each item as one line of compact JSON in order and exits 0 when the stream ends, and exits 1 with <code>: <message> when it fails",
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
      }),
    60_000,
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
});
