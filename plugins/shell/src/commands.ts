import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { JobId } from "@usepico/jobs/api";
import { SessionId } from "@usepico/transcript/api";
import { type Ending, lost, parseEnding } from "./ending.ts";
import { liveWindow, shownLimit } from "./limits.ts";

export const Meta = Schema.Struct({
  command: Schema.String,
  title: Schema.optionalKey(Schema.String),
  cwd: Schema.String,
  timeout: Schema.Int,
  session: Schema.NullOr(SessionId),
  started: Schema.Int,
  call: Schema.optionalKey(Schema.String),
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

const commandDir = (root: string, session: SessionId | undefined, id: JobId) =>
  `${root}/${session ?? noSession}/${id}`;

export const outPath = (dir: string) => `${dir}/out`;

const replaced = (fs: FileSystem.FileSystem, path: string, text: string) =>
  Effect.andThen(fs.writeFileString(`${path}.tmp`, text), fs.rename(`${path}.tmp`, path));

const missing = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => Effect.map(fs.exists(path), (there) => !there));

const textOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.readFileString(path).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    ),
  );

const endingOf = (text: string): Ending =>
  parseEnding(text) ?? { _tag: "Killed", reason: text.trim() };

export const store = (root: string) => {
  let written = 0;
  return {
    made: (id: JobId, meta: Meta) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = commandDir(root, meta.session ?? undefined, id);
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* replaced(fs, `${dir}/meta.json`, yield* Schema.encodeEffect(MetaJson)(meta));
        return dir;
      }).pipe(Effect.orDie),
    dir: (session: SessionId, id: JobId) => commandDir(root, session, id),
    removeSession: (session: SessionId) =>
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.remove(`${root}/${session}`, { recursive: true, force: true }),
      ),
    ids: (session: SessionId) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sessionDir = `${root}/${session}`;
        if (!(yield* fs.exists(sessionDir))) return new Set<JobId>();
        const ids = new Set<JobId>();
        for (const name of yield* fs.readDirectory(sessionDir)) {
          const id = Schema.decodeOption(JobId)(name);
          if (Option.isSome(id)) ids.add(id.value);
        }
        return ids;
      }).pipe(Effect.orDie),
    load: (session: SessionId, id: JobId) =>
      Effect.gen(function* () {
        const dir = commandDir(root, session, id);
        const meta = yield* textOf(`${dir}/meta.json`);
        const pid = ((yield* textOf(`${dir}/pid`)) ?? "").trim();
        const decoded = Schema.decodeOption(MetaJson)(meta ?? "");
        return Option.isSome(decoded) && pidPattern.test(pid)
          ? ({ id, dir, meta: decoded.value, pid: Number(pid) } satisfies Command)
          : undefined;
      }).pipe(Effect.orDie),
    meta: (session: SessionId, id: JobId) =>
      Effect.map(textOf(`${commandDir(root, session, id)}/meta.json`), (text) =>
        Option.getOrUndefined(Schema.decodeOption(MetaJson)(text ?? "")),
      ).pipe(Effect.orDie),
    pid: (dir: string) =>
      Effect.map(textOf(`${dir}/pid`), (text) => {
        const pid = (text ?? "").trim();
        return pidPattern.test(pid) ? Number(pid) : undefined;
      }).pipe(Effect.orDie),
    newest: (session: SessionId, matches: (meta: Meta) => boolean) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sessionDir = `${root}/${session}`;
        if (!(yield* fs.exists(sessionDir))) return undefined;
        for (const name of (yield* fs.readDirectory(sessionDir)).toSorted().toReversed()) {
          const id = Schema.decodeOption(JobId)(name);
          if (Option.isNone(id)) continue;
          const meta = Option.getOrUndefined(
            Schema.decodeOption(MetaJson)((yield* textOf(`${sessionDir}/${name}/meta.json`)) ?? ""),
          );
          if (meta !== undefined && matches(meta))
            return { id: id.value, dir: `${sessionDir}/${name}`, meta };
        }
        return undefined;
      }).pipe(Effect.orDie),
    isLive: (id: JobId) =>
      Effect.map(missing(`${root}/${liveDir}/${id}`), (gone) => !gone).pipe(Effect.orDie),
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
      const found: Array<{ readonly id: JobId; readonly session: SessionId }> = [];
      for (const name of (yield* fs.readDirectory(dir)).toSorted()) {
        const id = Schema.decodeOption(JobId)(name);
        if (Option.isNone(id)) continue;
        const text = yield* Effect.orElseSucceed(textOf(`${dir}/${name}`), () => undefined);
        const session = Schema.decodeOption(SessionId)((text ?? "").trim());
        if (Option.isSome(session)) found.push({ id: id.value, session: session.value });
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
        text === undefined ? lost : endingOf(text),
      ).pipe(Effect.orDie),
    endedAs: (dir: string) =>
      Effect.map(textOf(`${dir}/exit`), (text) =>
        text === undefined ? undefined : endingOf(text),
      ).pipe(Effect.orDie),
    hasOut: (dir: string) => Effect.map(missing(`${dir}/out`), (gone) => !gone).pipe(Effect.orDie),
    ended: (dir: string) => Effect.map(missing(`${dir}/exit`), (gone) => !gone).pipe(Effect.orDie),
    stopLine: (dir: string, line: string) =>
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.writeFileString(`${dir}/stop`, `${line}\n`),
      ).pipe(Effect.orDie),
    exitLine: (dir: string, line: string) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const temporary = `${dir}/exit.pico${written++}.tmp`;
        yield* fs.writeFileString(temporary, `${line}\n`);
        yield* fs.link(temporary, `${dir}/exit`).pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "AlreadyExists",
            () => Effect.void,
          ),
        );
        yield* fs.remove(temporary, { force: true });
      }).pipe(Effect.orDie),
    window: (dir: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = outPath(dir);
          if (!(yield* fs.exists(path))) return { bytes: new Uint8Array(), fromStart: true };
          const size = Number((yield* fs.stat(path)).size);
          const take = Math.min(size, liveWindow);
          const file = yield* fs.open(path);
          yield* file.seek(BigInt(size - take), "start");
          const bytes = yield* file.readAlloc(take);
          return {
            bytes: bytes._tag === "Some" ? bytes.value : new Uint8Array(),
            fromStart: take === size,
          };
        }),
      ).pipe(Effect.orDie),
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
  };
};

export type Store = ReturnType<typeof store>;
