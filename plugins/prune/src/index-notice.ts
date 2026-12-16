import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const cap = 8192;

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).length;

const noticeText = (path: string, file: string): string | undefined => {
  if (file.trim() === "") return undefined;
  const ended = file.endsWith("\n");
  const lines = (ended ? file.slice(0, -1) : file).split("\n");
  if (bytes(file) <= cap) return [path, ...lines].join("\n");
  let from = lines.length;
  for (let size = ended ? 1 : 0; from > 0; from--) {
    size += bytes(lines[from - 1] ?? "") + (from < lines.length ? 1 : 0);
    if (size > cap) break;
  }
  const kept = lines.slice(from);
  return [`${path}, newest ${kept.length} of ${lines.length} lines`, ...kept].join("\n");
};

export const indexNotice = (dir: string, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir, { recursive: true });
    return noticeText(path, yield* fs.readFileString(path));
  }).pipe(
    Effect.catch((error) =>
      error.reason._tag === "NotFound"
        ? Effect.undefined
        : Effect.as(
            Effect.logWarning(
              `unable to read '${path}': ${error.reason._tag}; leaving it out of the request`,
            ),
            undefined,
          ),
    ),
    Effect.provide(BunFileSystem.layer),
  );
