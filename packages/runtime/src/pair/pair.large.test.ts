import { describe, expect, it } from "@effect/vitest";
import { hostname } from "node:os";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as JsQr from "jsqr";
import { OfferLink } from "@usepico/devices/api";
import { serve } from "@usepico/relay-service/local";
import { seedSettings } from "@usepico/settings/testing";
import { built, homeWith, pathWithServiceManagers } from "../../test/lifecycle-process.ts";
import { pairedWith } from "../../test/phone.ts";
import { escape, imageOf } from "../../test/qr-image.ts";
import { clientOf, fileText, removed, serverFile, writeFile } from "../../test/runtime-process.ts";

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

const expectPairingOutput = (stdout: string, home: string) => {
  const shown = parts(stdout);
  expect(shown.header).toBe(
    `Scan with pico on your phone to pair with ${computerName}/${home.split("/").pop()}:`,
  );
  expect(shown.blanks).toEqual(["", "", ""]);
  expect(shown.code.length).toBeGreaterThan(0);
  for (const line of shown.code) expect(line.replace(markup, "")).toBe("");
  expect(decoded(shown.code)).toBe(shown.link);
  expect(shown.after).toHaveLength(3);
  expect(shown.after[0]).toMatch(/^The link expires in 10 minutes, at \d\d:\d\d UTC\.$/u);
  expect(shown.after[1]).toBe(
    "Anyone with the link can control this pico: treat it like a password.",
  );
  expect(shown.after[2]).toBe("");
  return shown;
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

describe("usepico pair", () => {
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
    "exits 1 with one line that gives the reason and does not name `usepico start` when the launcher runs but pico cannot be reached",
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
        expect(run.stderr).not.toContain("usepico start");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 3 with one line that names `usepico start` and prints nothing when pico does not run",
    () =>
      Effect.gen(function* () {
        const { pico, home } = yield* picoWith(relayOn, "ws://127.0.0.1:9");
        expect(yield* pico("pair")).toEqual({
          code: 3,
          stdout: "",
          stderr: `usepico: pico is not running for ${home}; start it with \`usepico start\`\n`,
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
        expect(run.stderr).toContain("`usepico pair --relay wss://relay.example`");
        expect(run.stderr).toContain('enabled = true under [plugins."@usepico/relay"]');
        expect(run.stderr).toContain("pico/relay/url");
      }).pipe(Effect.scoped),
    180_000,
  );
});

const savedAddress = (home: string) =>
  Effect.flatMap(clientOf(home), (client) =>
    client.call("pico/settings/get", { key: "pico/relay/url" }),
  ).pipe(
    Effect.map((outcome) => (outcome as { output: unknown }).output),
    Effect.scoped,
  );

const routeOf = (link: string) =>
  Effect.map(Effect.orDie(Schema.decodeEffect(OfferLink)(link)), ({ routes }) => routes[0]?.relay);

describe("usepico pair --relay", () => {
  it.live(
    "turns the relay on with one restart, saves the address, prints what usepico pair prints, and a second run restarts nothing",
    () =>
      Effect.gen(function* () {
        const relay = yield* serve({});
        const mine = '# mine\n[plugins."@usepico/titles"]\nenabled = true\n';
        const { pico, home, status } = yield* picoWith(mine, "");
        expect((yield* pico("start")).code).toBe(0);
        const before = status().launcher?.daemon?.pid;
        const first = yield* pico("pair", "--relay", relay.url);
        expect(first.code).toBe(0);
        expect(first.stderr).toContain("restarting pico to turn on pico/relay");
        expect(status().launcher?.daemon?.pid).not.toBe(before);
        const shown = expectPairingOutput(first.stdout, home);
        expect(yield* pairedWith(shown.link)).toMatchObject({ _tag: "Paired" });
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(`${mine}\n${relayOn}`);
        expect(yield* savedAddress(home)).toBe(relay.url);

        const running = status().launcher?.daemon?.pid;
        const again = yield* pico("pair", "--relay", relay.url);
        expect(again.code).toBe(0);
        expect(again.stderr).toBe("");
        expect(status().launcher?.daemon?.pid).toBe(running);
        expect(yield* pairedWith(expectPairingOutput(again.stdout, home).link)).toMatchObject({
          _tag: "Paired",
        });

        const spelled = yield* pico("pair", "--relay", `${relay.url.toUpperCase()}/`);
        expect(spelled.stderr).toBe("");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "saves a changed address without a restart, offers a link through it, and says that phones paired through the old one have to pair again",
    () =>
      Effect.gen(function* () {
        const first = yield* serve({});
        const second = yield* serve({});
        const { pico, home, status } = yield* picoWith(relayOn, first.url);
        expect((yield* pico("start")).code).toBe(0);
        const running = status().launcher?.daemon?.pid;
        const run = yield* pico("pair", "--relay", second.url);
        expect(run.code).toBe(0);
        expect(status().launcher?.daemon?.pid).toBe(running);
        expect(run.stderr).toBe(
          `usepico: the relay address changed from ${first.url}; phones paired through it have to pair again\n`,
        );
        const { link } = expectPairingOutput(run.stdout, home);
        expect(yield* routeOf(link)).toBe(second.url);
        expect(yield* pairedWith(link)).toMatchObject({ _tag: "Paired" });
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "finishes the work when pico.toml turned the relay on and pico was not restarted since, and names the address saved before it",
    () =>
      Effect.gen(function* () {
        const old = yield* serve({});
        const relay = yield* serve({});
        const { pico, home, status } = yield* picoWith("", old.url);
        expect((yield* pico("start")).code).toBe(0);
        yield* writeFile(`${home}/user/pico.toml`, relayOn);
        const before = status().launcher?.daemon?.pid;
        const run = yield* pico("pair", "--relay", relay.url);
        expect(run.code).toBe(0);
        expect(status().launcher?.daemon?.pid).not.toBe(before);
        expect(run.stderr).toContain("restarting pico to turn on pico/relay");
        expect(run.stderr).toContain(
          `the relay address changed from ${old.url}; phones paired through it have to pair again`,
        );
        expect(yield* pairedWith(expectPairingOutput(run.stdout, home).link)).toMatchObject({
          _tag: "Paired",
        });
        expect(yield* savedAddress(home)).toBe(relay.url);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live.each([
    ["http://x"] as const,
    [""] as const,
    ["wss://relay.example/path"] as const,
    ["wss://user:hunter2@relay.example"] as const,
  ])(
    "exits 64 with the form of an address for %j, does not print the address, and changes nothing",
    ([address]) =>
      Effect.gen(function* () {
        const { pico, home, status } = yield* picoWith(relayOn, "ws://127.0.0.1:9");
        expect((yield* pico("start")).code).toBe(0);
        const running = status().launcher?.daemon?.pid;
        const run = yield* pico("pair", "--relay", address);
        expect(run.code).toBe(64);
        expect(run.stdout).toBe("");
        expect(run.stderr).toContain(
          "--relay: Expected wss:// and a host, such as wss://relay.example",
        );
        expect(run.stderr).not.toContain("hunter2");
        expect(run.stderr).not.toContain("/path");
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(relayOn);
        expect(yield* savedAddress(home)).toBe("ws://127.0.0.1:9");
        expect(status().launcher?.daemon?.pid).toBe(running);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 64 for --relay without a value and names the form of an address on stderr, before it asks pico anything, also when pico does not run",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* picoWith("", "");
        const run = yield* pico("pair", "--relay");
        expect(run.code).toBe(64);
        expect(run.stderr).toContain(
          "Missing value for flag --relay. Expected: wss://relay.example",
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "exits 3 with nothing on stdout and pico.toml unchanged when pico does not run",
    () =>
      Effect.gen(function* () {
        const { pico, home } = yield* picoWith("", "");
        const run = yield* pico("pair", "--relay", "ws://127.0.0.1:9");
        expect(run).toEqual({
          code: 3,
          stdout: "",
          stderr: `usepico: pico is not running for ${home}; start it with \`usepico start\`\n`,
        });
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe("");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "exits 1 with the reason pico gives when pico.toml sets the relay in a form that cannot be switched, and pico keeps running",
    () =>
      Effect.gen(function* () {
        const inline = '[plugins]\n"@usepico/relay" = { enabled = false }\n';
        const { pico, home, status } = yield* picoWith(inline, "");
        expect((yield* pico("start")).code).toBe(0);
        const running = status().launcher?.daemon?.pid;
        const run = yield* pico("pair", "--relay", "ws://127.0.0.1:9");
        expect(run.code).toBe(1);
        expect(run.stdout).toBe("");
        expect(run.stderr).toContain('cannot change enabled for "@usepico/relay"');
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(inline);
        expect(status().launcher?.daemon?.pid).toBe(running);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "exits 1 with the reason of pico/settings when it is off, prints nothing, and pico keeps running",
    () =>
      Effect.gen(function* () {
        const toml = `${relayOn}[plugins."@usepico/settings"]\nenabled = false\n`;
        const { pico, status } = yield* picoWith(toml, "");
        expect((yield* pico("start")).code).toBe(0);
        const running = status().launcher?.daemon?.pid;
        const run = yield* pico("pair", "--relay", "ws://127.0.0.1:9");
        expect({ code: run.code, stdout: run.stdout }).toEqual({ code: 1, stdout: "" });
        expect(run.stderr).toBe(
          "usepico: action pico/settings/get not found: no plugin that is on defines it\n",
        );
        expect(status().launcher?.daemon?.pid).toBe(running);
      }).pipe(Effect.scoped),
    180_000,
  );
});
