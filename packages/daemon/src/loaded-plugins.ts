import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

const stateFile = (home: string, name: string) =>
  Path.Path.useSync((path) => path.join(home, "state", name));

const textOf = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeedNone,
    ),
  );

const installed = (home: string) => Effect.flatMap(stateFile(home, "plugins.json"), textOf);

const loadedFile = (home: string) => stateFile(home, "plugins-loaded.json");

// Builds the host while it records the state/plugins.json it loads in state/plugins-loaded.json. The
// record is gone from the start until the host is up, and stays gone when plugins.json changed
// while the host read it, so a missing record means the daemon may not run what plugins.json names.
export const recordingLoaded = <A, E, R>(home: string, build: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* loadedFile(home);
    yield* fs.remove(file, { force: true });
    // A plugins.json the host cannot read is the host's error to report, so here it counts as none.
    const readable = installed(home).pipe(Effect.orElseSucceed(Option.none<string>));
    const before = yield* readable;
    const built = yield* build;
    const after = yield* readable;
    if (Option.isSome(before) && Equal.equals(before, after)) {
      yield* fs.writeFileString(`${file}.tmp`, before.value);
      yield* fs.rename(`${file}.tmp`, file);
    }
    return built;
  });

// Whether the daemon that last booted on home loaded the state/plugins.json that is there now. With
// no plugins.json, it loaded none; a daemon that is still booting has loaded nothing yet.
export const loadsInstalled = (home: string) =>
  Effect.gen(function* () {
    const loaded = yield* Effect.flatMap(loadedFile(home), textOf);
    return Equal.equals(loaded, yield* installed(home));
  });
