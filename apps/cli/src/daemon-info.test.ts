import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonFileOf, daemonOn, homeWith, parsedJson, ran } from "../test/processes.ts";

describe("pico-agent daemon info", () => {
  it.live(
    "prints the home, pid, url and protocol version, and only --json adds the token",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const daemon = yield* daemonOn(home);
        const file = yield* daemonFileOf(home.home);
        expect(file.pid).toBe(daemon.pid);
        const text = yield* ran(home.root, ["daemon", "info", "--home", home.home]);
        expect(text).toStrictEqual({
          code: 0,
          stdout: [
            `home: ${home.home}`,
            `pid: ${file.pid}`,
            `url: ws://127.0.0.1:${file.port}/rpc`,
            "protocol version: 2",
            "",
          ].join("\n"),
          stderr: "",
        });
        const json = yield* ran(home.root, ["daemon", "info", "--json", "--home", home.home]);
        expect(json).toStrictEqual({
          code: 0,
          stdout: [
            "{",
            `  "home": "${home.home}",`,
            `  "pid": ${file.pid},`,
            `  "url": "ws://127.0.0.1:${file.port}/rpc",`,
            '  "protocolVersion": 2,',
            `  "token": "${file.token}"`,
            "}",
            "",
          ].join("\n"),
          stderr: "",
        });
      }),
    60_000,
  );

  it.live(
    "finds the daemon through --home, else PICO_HOME, else ~/.pico-next",
    () =>
      Effect.gen(function* () {
        const { root } = yield* homeWith([]);
        const fallback = { root, home: `${root}/.pico-next` };
        yield* daemonOn(fallback);
        const homeOf = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>>) =>
          Effect.map(
            ran(root, ["daemon", "info", "--json", ...args], env),
            ({ code, stdout, stderr }) =>
              code === 0 ? (parsedJson(stdout) as { readonly home: string }).home : stderr,
          );
        expect(yield* homeOf([], {})).toBe(fallback.home);
        expect(yield* homeOf([], { PICO_HOME: fallback.home, HOME: `${root}/elsewhere` })).toBe(
          fallback.home,
        );
        expect(yield* homeOf(["--home", fallback.home], { PICO_HOME: `${root}/elsewhere` })).toBe(
          fallback.home,
        );
        expect(yield* homeOf([], { PICO_HOME: `${root}/elsewhere` })).toContain(
          `${root}/elsewhere/state/daemon.json does not exist`,
        );
      }),
    60_000,
  );
});
