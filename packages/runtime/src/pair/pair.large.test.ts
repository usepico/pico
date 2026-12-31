import { describe, expect, it } from "@effect/vitest";
import { hostname } from "node:os";
import * as Effect from "effect/Effect";
import * as JsQr from "jsqr";
import { serve } from "@usepico/relay-service/local";
import { seedSettings } from "@usepico/settings/testing";
import { built, homeWith, pathWithServiceManagers } from "../../test/lifecycle-process.ts";
import { pairedWith } from "../../test/phone.ts";
import { escape, imageOf } from "../../test/qr-image.ts";
import { removed, serverFile, writeFile } from "../../test/runtime-process.ts";

const relayOn = '[plugins."@usepico/relay"]\nenabled = true\n';

const sgr = new RegExp(`${escape}\\[[\\d;]*m`, "gu");
const markup = new RegExp(`${escape}\\[38;5;(?:16|231);48;5;(?:16|231)m|▄|${escape}\\[0m`, "gu");
const visible = (line: string) => line.replace(sgr, "");

// The printed output cut into its parts: the lines before the code, the code, the link, and what follows it.
const parts = (stdout: string) => {
  const lines = stdout.split("\n");
  const at = lines.findIndex((line) => line.startsWith("usepico://"));
  return {
    header: lines[0],
    code: lines.slice(2, at - 1),
    link: lines[at] ?? "",
    after: lines.slice(at + 2),
    blanks: [lines[1], lines[at - 1], lines[at + 1]],
  };
};

const jsQR = JsQr.default.default;

const decoded = (code: ReadonlyArray<string>) => {
  const { data, width, height } = imageOf(code);
  return jsQR(data, width, height)?.data;
};

// pico asks scutil for the computer's name on macOS only, and uses the hostname on every other platform.
const computerName = process.platform === "darwin" ? "Harbor" : hostname();

const picoWith = (toml: string, relay: string) =>
  Effect.gen(function* () {
    const picoHome = yield* homeWith(built);
    const { root, home, run } = picoHome;
    yield* writeFile(`${home}/user/pico.toml`, toml);
    if (relay !== "")
      yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/relay/url": relay });
    yield* writeFile(`${root}/fake-bin/scutil`, `#!/bin/sh\necho Harbor\n`);
    Bun.spawnSync(["chmod", "+x", `${root}/fake-bin/scutil`]);
    const env = { PATH: `${root}/fake-bin:${yield* pathWithServiceManagers(root)}`, TZ: "UTC" };
    return {
      ...picoHome,
      pico: (...args: ReadonlyArray<string>) => run(args, env),
      picoIn: (zone: string, ...args: ReadonlyArray<string>) => run(args, { ...env, TZ: zone }),
    };
  });

describe("pico pair", () => {
  it.live(
    "prints a code that decodes to the link beside it, with the host's name and when the link expires, exits 0, and each run's link replaces the one before",
    () =>
      Effect.gen(function* () {
        const relay = yield* serve({});
        const { pico, home } = yield* picoWith(relayOn, relay.url);
        expect((yield* pico("start")).code).toBe(0);
        const before = Date.now();
        const first = yield* pico("pair");
        const after = Date.now();
        expect(first.code).toBe(0);
        expect(first.stderr).toBe("");
        const shown = parts(first.stdout);
        expect(shown.header).toBe(
          `Scan with pico on your phone to pair with ${computerName}/${home.split("/").pop()}:`,
        );
        expect(shown.blanks).toEqual(["", "", ""]);
        expect(decoded(shown.code)).toBe(shown.link);
        const printed = /^The link expires in 10 minutes, at (\d\d):(\d\d) UTC\.$/u.exec(
          shown.after[0] ?? "",
        );
        expect(printed).not.toBeNull();
        const minuteOfDay = (millis: number) => Math.floor(millis / 60_000) % 1440;
        const earliest = minuteOfDay(before + 600_000);
        const span = (minuteOfDay(after + 600_000) - earliest + 1440) % 1440;
        const offset = (Number(printed?.[1]) * 60 + Number(printed?.[2]) - earliest + 1440) % 1440;
        expect(offset).toBeLessThanOrEqual(span);
        expect(shown.after[1]).toBe(
          "Anyone with the link can control this pico: treat it like a password.",
        );
        const second = parts((yield* pico("pair")).stdout);
        expect(second.link).not.toBe(shown.link);
        expect(yield* pairedWith(shown.link)).toMatchObject({
          _tag: "AuthRejected",
          reason: "unknown",
        });
        expect(yield* pairedWith(second.link)).toMatchObject({
          _tag: "Paired",
          hostName: shown.header?.replace(/^.*pair with (.*):$/u, "$1"),
        });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live.each([20, 60])(
    "draws the code of a relay address of %s characters in 80 columns or fewer, in explicit black on white",
    (length) =>
      Effect.gen(function* () {
        const relay = `wss://${"r".repeat(length - "wss://".length - ".invalid".length)}.invalid`;
        expect(relay).toHaveLength(length);
        const { pico } = yield* picoWith(relayOn, relay);
        expect((yield* pico("start")).code).toBe(0);
        const run = yield* pico("pair");
        expect(run.code).toBe(0);
        const { code, link } = parts(run.stdout);
        expect(decoded(code)).toBe(link);
        expect(code.slice(0, 2).join("")).not.toContain(";16");
        for (const line of code) {
          expect(line.startsWith(`${escape}[38;5;231;48;5;231m▄▄▄▄`)).toBe(true);
          expect(visible(line).length).toBeLessThanOrEqual(80);
          expect(line.endsWith(`${escape}[0m`)).toBe(true);
          expect(line.replace(markup, "")).toBe("");
        }
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "shows the expiry as a clock time in the time zone of the terminal",
    () =>
      Effect.gen(function* () {
        const relay = yield* serve({});
        const { pico, picoIn } = yield* picoWith(relayOn, relay.url);
        expect((yield* pico("start")).code).toBe(0);
        const utc = parts((yield* pico("pair")).stdout).after[0];
        const tokyo = parts((yield* picoIn("Asia/Tokyo", "pair")).stdout).after[0];
        expect(utc).toMatch(/at \d\d:\d\d UTC\.$/u);
        expect(tokyo).toMatch(/at \d\d:\d\d GMT\+9\.$/u);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 1 with one line that gives the reason and does not name `pico start` when the launcher runs but pico cannot be reached",
    () =>
      Effect.gen(function* () {
        const relay = yield* serve({});
        const { pico, home } = yield* picoWith(relayOn, relay.url);
        expect((yield* pico("start")).code).toBe(0);
        yield* removed(serverFile(home));
        const run = yield* pico("pair");
        expect(run.code).toBe(1);
        expect(run.stdout).toBe("");
        expect(run.stderr.trimEnd().split("\n")).toHaveLength(1);
        expect(run.stderr).toContain("pico/server is not running");
        expect(run.stderr).not.toContain("pico start");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 3 with one line that names `pico start` and prints nothing when pico does not run",
    () =>
      Effect.gen(function* () {
        const { pico, home } = yield* picoWith(relayOn, "ws://127.0.0.1:9");
        expect(yield* pico("pair")).toEqual({
          code: 3,
          stdout: "",
          stderr: `pico: pico is not running for ${home}; start it with \`pico start\`\n`,
        });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live.each([
    ["relay is off", "", "ws://127.0.0.1:9"] as const,
    ["has no address", relayOn, ""] as const,
  ])(
    "exits 1 with one line that says what to turn on and prints nothing when pico/relay %s",
    ([, toml, address]) =>
      Effect.gen(function* () {
        const { pico } = yield* picoWith(toml, address);
        expect((yield* pico("start")).code).toBe(0);
        const run = yield* pico("pair");
        expect(run.code).toBe(1);
        expect(run.stdout).toBe("");
        expect(run.stderr.trimEnd().split("\n")).toHaveLength(1);
        expect(run.stderr).toContain('enabled = true under [plugins."@usepico/relay"]');
        expect(run.stderr).toContain("pico/relay/url");
      }).pipe(Effect.scoped),
    180_000,
  );
});
