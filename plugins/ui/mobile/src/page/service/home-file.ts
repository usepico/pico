import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { readServerFile } from "@usepico/server/protocol";
import { type ConnectionSource, loopback } from "@usepico/ui-page/front-end";
import type { Launch } from "@usepico/ui-page/launch";
import { HomeFile } from "../../home-file.ts";

// Reads the home file's text, or undefined while there is none.
export type ReadHomeFile = Effect.Effect<string | undefined, string>;

const noHome = "could not find a home: run bun run mobile -- --home <dir> on the Mac";

const read = (readHomeFile: ReadHomeFile) =>
  Effect.flatMap(readHomeFile, (text) =>
    text === undefined
      ? Effect.fail(noHome)
      : Schema.decodeEffect(HomeFile)(text).pipe(
          Effect.mapError((error) => `the home file is damaged: ${error.message}`),
        ),
  );

export const launchFrom = (readHomeFile: ReadHomeFile): Effect.Effect<Launch> =>
  Effect.match(read(readHomeFile), {
    onFailure: (problem) => ({ _tag: "NoHome", problem }),
    onSuccess: ({ serverDir }) => ({ _tag: "Home", serverDir }),
  });

const filesOf = ({ serverJson }: typeof HomeFile.Type) =>
  FileSystem.makeNoop({
    readFile: (path) =>
      serverJson._tag === "Read"
        ? Effect.succeed(new TextEncoder().encode(serverJson.text))
        : Effect.fail(
            PlatformError.systemError({
              _tag: serverJson.code === "ENOENT" ? "NotFound" : "Unknown",
              module: "FileSystem",
              method: "readFile",
              pathOrDescriptor: path,
              cause: { code: serverJson.code },
            }),
          ),
  });

// The pico of the home the app was launched for, read again each time it is asked. A home file that
// names another home is not followed, because what this page stores is under the launched home's keys.
export const fromHomeFile = (launch: Launch, readHomeFile: ReadHomeFile): ConnectionSource =>
  launch._tag === "NoHome"
    ? Effect.fail({ message: launch.problem })
    : read(readHomeFile).pipe(
        Effect.mapError((message) => ({ message })),
        Effect.filterOrFail(
          ({ serverDir }) => serverDir === launch.serverDir,
          ({ serverDir }) => ({
            message: `pico now runs from ${serverDir}: close the app and open it again`,
          }),
        ),
        Effect.flatMap((file) =>
          readServerFile(launch.serverDir).pipe(
            Effect.provideService(FileSystem.FileSystem, filesOf(file)),
          ),
        ),
        Effect.map(loopback),
      );
