import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Host from "@usepico/host";

const PluginOff = Schema.Struct({ package: Schema.String, reason: Schema.String });

const LastStart = Schema.fromJsonString(
  Schema.Struct({ pid: Schema.Int, plugins: Schema.Array(PluginOff) }),
);

const fileIn = (home: string) => `${home}/state/plugins-off.json`;

// Replaced whole, so that a reader never sees half a file. A start goes on without it.
export const writePluginsOff = (home: string, report: Host.Report["Service"]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = fileIn(home);
    const next = `${file}.next`;
    const plugins = report.plugins.flatMap(({ package: pkg, status }) =>
      status._tag === "Off" && status.problem ? [{ package: pkg, reason: status.reason }] : [],
    );
    const text = yield* Schema.encodeEffect(LastStart)({ pid: process.pid, plugins });
    yield* fs.writeFileString(next, text, { mode: 0o600 });
    // The umask may have taken bits from the mode above.
    yield* fs.chmod(next, 0o600);
    yield* fs.rename(next, file);
  }).pipe(Effect.ignore({ log: true, message: "state/plugins-off.json was not written" }));

// The plugins that a problem turned off when the daemon with this pid started, or none when the file is
// another daemon's.
export const pluginsOff = (home: string, pid: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const last = yield* Schema.decodeEffect(LastStart)(yield* fs.readFileString(fileIn(home)));
    return last.pid === pid ? last.plugins : [];
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<typeof PluginOff.Type> => []));
