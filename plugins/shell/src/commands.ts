import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { JobId } from "@pico/plugin-jobs/api";
import { SessionId } from "@pico/plugin-transcript/api";
import { type Ending, lost, parseEnding } from "./ending.ts";
import { shownLimit } from "./limits.ts";

export const Meta = Schema.Struct({
  command: Schema.String,
  cwd: Schema.String,
  timeout: Schema.Int,
  session: Schema.NullOr(SessionId),
  started: Schema.Int,
});
export type Meta = typeof Meta.Type;

export interface Command {
  readonly id: JobId;
  readonly dir: string;
  readonly meta: Meta;
  readonly pid: number;
}

export interface Tail {
  readonly text: string;
  readonly cut: boolean;
}

const MetaJson = Schema.fromJsonString(Meta);
const pidPattern = /^[1-9]\d*$/u;
const noSession = "_";
const liveDir = "live";

export const commandDir = (root: string, session: SessionId | undefined, id: JobId) =>
  `${root}/${session ?? noSession}/${id}`;

export const outPath = (dir: string) => `${dir}/out`;

const replaced = (fs: FileSystem.FileSystem, path: string, text: string) =>
  Effect.andThen(fs.writeFileString(`${path}.tmp`, text), fs.rename(`${path}.tmp`, path));

const missing = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => Effect.map(fs.exists(path), (there) => !there));

const textOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.flatMap(fs.exists(path), (there) =>
      there
        ? Effect.map(fs.readFileString(path), (text): string | undefined => text)
        : Effect.succeed(undefined),
    ),
  );

export const store = (root: string) => ({
  made: (id: JobId, meta: Meta) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = commandDir(root, meta.session ?? undefined, id);
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* replaced(fs, `${dir}/meta.json`, Schema.encodeSync(MetaJson)(meta));
      return dir;
    }).pipe(Effect.orDie),
  load: (session: SessionId, id: JobId) =>
    Effect.gen(function* () {
      const dir = commandDir(root, session, id);
      const meta = Schema.decodeUnknownOption(MetaJson)((yield* textOf(`${dir}/meta.json`)) ?? "");
      const pid = ((yield* textOf(`${dir}/pid`)) ?? "").trim();
      return meta._tag === "Some" && pidPattern.test(pid)
        ? ({ id, dir, meta: meta.value, pid: Number(pid) } satisfies Command)
        : undefined;
    }).pipe(Effect.orDie),
  live: (id: JobId, session: SessionId) =>
    Effect.flatMap(FileSystem.FileSystem, (fs) =>
      Effect.andThen(
        fs.makeDirectory(`${root}/${liveDir}`, { recursive: true }),
        replaced(fs, `${root}/${liveDir}/${id}`, session),
      ),
    ).pipe(Effect.orDie),
  settled: (id: JobId) =>
    Effect.flatMap(FileSystem.FileSystem, (fs) =>
      fs.remove(`${root}/${liveDir}/${id}`, { force: true }),
    ).pipe(Effect.orDie),
  unsettled: Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${root}/${liveDir}`;
    if (!(yield* fs.exists(dir))) return [];
    const names = yield* fs.readDirectory(dir);
    const found: Array<{ readonly id: JobId; readonly session: SessionId }> = [];
    for (const name of names.toSorted()) {
      const id = Schema.decodeUnknownOption(JobId)(name);
      const session = Schema.decodeUnknownOption(SessionId)(
        ((yield* textOf(`${dir}/${name}`)) ?? "").trim(),
      );
      if (id._tag === "Some" && session._tag === "Some")
        found.push({ id: id.value, session: session.value });
    }
    return found;
  }).pipe(Effect.orDie),
  markJob: (dir: string) =>
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(`${dir}/job`, "")).pipe(
      Effect.orDie,
    ),
  isJob: (dir: string) => Effect.map(missing(`${dir}/job`), (gone) => !gone).pipe(Effect.orDie),
  ending: (dir: string) =>
    Effect.map(textOf(`${dir}/exit`), (text): Ending =>
      text === undefined ? lost : (parseEnding(text) ?? { _tag: "Killed", reason: text.trim() }),
    ).pipe(Effect.orDie),
  ended: (dir: string) => Effect.map(missing(`${dir}/exit`), (gone) => !gone).pipe(Effect.orDie),
  stopLine: (dir: string, line: string) =>
    Effect.flatMap(FileSystem.FileSystem, (fs) =>
      fs.writeFileString(`${dir}/stop`, `${line}\n`),
    ).pipe(Effect.orDie),
  exitLine: (dir: string, line: string) =>
    Effect.flatMap(FileSystem.FileSystem, (fs) => replaced(fs, `${dir}/exit`, `${line}\n`)).pipe(
      Effect.orDie,
    ),
  tail: (dir: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = outPath(dir);
        if (!(yield* fs.exists(path))) return { text: "", cut: false } satisfies Tail;
        const size = Number((yield* fs.stat(path)).size);
        // A character takes at most 4 bytes in UTF-8.
        const take = Math.min(size, shownLimit * 4);
        const file = yield* fs.open(path);
        yield* file.seek(BigInt(size - take), "start");
        const bytes = yield* file.readAlloc(take);
        const decoded = new TextDecoder().decode(
          bytes._tag === "Some" ? bytes.value : new Uint8Array(),
        );
        const cut = take < size || decoded.length > shownLimit;
        return { text: cut ? decoded.slice(-shownLimit) : decoded, cut } satisfies Tail;
      }),
    ).pipe(Effect.orDie),
});

export type Store = ReturnType<typeof store>;
