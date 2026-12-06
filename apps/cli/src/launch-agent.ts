import * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { CommandFailed, Unavailable } from "./exit-code.ts";

export interface Place {
  readonly home: string;
  readonly userHome: string;
  readonly uid: number;
  readonly checkout: string;
  readonly bun: string;
}

export interface LaunchAgent {
  readonly label: string;
  readonly domain: string;
  readonly service: string;
  readonly file: string;
  readonly supervisor: string;
  readonly content: string;
}

const xml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const string = (text: string) => `<string>${xml(text)}</string>`;

const searchPath = ({ bun, userHome }: Place) =>
  [
    ...new Set([
      bun.slice(0, bun.lastIndexOf("/")),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      `${userHome}/.local/bin`,
      `${userHome}/.cargo/bin`,
      `${userHome}/.bun/bin`,
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ]),
  ].join(":");

const plist = (label: string, supervisor: string, place: Place) => {
  const log = `${place.home}/state/supervisor/launchd.log`;
  const argv = [
    supervisor,
    "run",
    "--home",
    place.home,
    "--",
    place.bun,
    "--no-install",
    `${place.checkout}/apps/daemon/src/main.ts`,
    "--home",
    place.home,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  ${string(label)}
  <key>ProgramArguments</key>
  <array>
${argv.map((arg) => `    ${string(arg)}`).join("\n")}
  </array>
  <key>WorkingDirectory</key>
  ${string(place.checkout)}
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    ${string(place.userHome)}
    <key>PICO_HOME</key>
    ${string(place.home)}
    <key>PATH</key>
    ${string(searchPath(place))}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ExitTimeOut</key>
  <integer>20</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  ${string(log)}
  <key>StandardErrorPath</key>
  ${string(log)}
</dict>
</plist>
`;
};

export const launchAgent = (place: Place, homeDigest: string): LaunchAgent => {
  const label = `dev.pico.agent.supervisor.${homeDigest.slice(0, 12)}`;
  const domain = `gui/${place.uid}`;
  const supervisor = `${place.checkout}/target/release/pico-supervisor`;
  return {
    label,
    domain,
    service: `${domain}/${label}`,
    file: `${place.userHome}/Library/LaunchAgents/${label}.plist`,
    supervisor,
    content: plist(label, supervisor, place),
  };
};

// The label names the home's real path, so a symlinked and a plain path to one home share it.
export const launchAgentOf = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const real = yield* fs.realPath(home).pipe(Effect.orElseSucceed(() => home));
    const checkout = yield* fs.realPath(path.resolve(import.meta.dirname, "../../.."));
    const place: Place = {
      home: real,
      userHome: yield* Config.String("HOME"),
      uid: process.getuid?.() ?? 0,
      checkout,
      bun: process.execPath,
    };
    const digest = yield* Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(real)),
    ).pipe(Effect.provide(Digest.layerWebCrypto));
    return launchAgent(place, digest);
  });

export const removedPlist = (agent: LaunchAgent) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(agent.file))) return false;
    yield* fs.remove(agent.file);
    return true;
  }).pipe(
    Effect.mapError(
      (error) => new CommandFailed({ message: `cannot remove ${agent.file}: ${error.message}` }),
    ),
  );

export const macOnly = (verb: string) =>
  process.platform === "darwin"
    ? Effect.void
    : Effect.fail(
        new Unavailable({
          message: `pico-agent daemon ${verb} is supported only on macOS`,
        }),
      );
