import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import { type Skill, type SkillFile, skillFile } from "./skill-file.ts";

export interface Places {
  readonly cwd: string;
  readonly home: string;
  readonly userSkills: string | undefined;
}

// What a skill file was last warned about, so a file warns once until it changes how it is broken.
export type Warned = Map<string, string>;

// Each skill file's last parse, reused while its modification time and size stay the same.
export type Parses = Map<string, { readonly stamp: string; readonly found: SkillFile }>;

export interface Memory {
  readonly warned: Warned;
  readonly parses: Parses;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const absent = (error: PlatformError.PlatformError) =>
  error.reason._tag === "NotFound" || error.reason._tag === "BadResource";

const warnOnce = (warned: Warned, path: string, reason: string) =>
  Effect.suspend(() => {
    if (warned.get(path) === reason) return Effect.void;
    warned.set(path, reason);
    return Effect.logWarning(`skipped skill ${path}: ${reason}`);
  });

const projectDirs = (cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const walked: Array<string> = [];
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      walked.push(dir);
      if (yield* Effect.orElseSucceed(fs.exists(path.join(dir, ".git")), () => false))
        return walked;
      if (path.dirname(dir) === dir) return [cwd];
    }
  });

export const skillRoots = ({ cwd, home, userSkills }: Places) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    return [
      ...(yield* projectDirs(cwd)).map((dir) => path.join(dir, ".agents", "skills")),
      ...(userSkills === undefined ? [] : [userSkills]),
      path.join(home, ".agents", "skills"),
    ];
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));

const parse = (file: string, { warned, parses }: Memory) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(file);
    const stamp = `${Option.getOrUndefined(info.mtime)?.getTime()}:${info.size}`;
    const cached = parses.get(file);
    if (cached?.stamp === stamp) return cached.found;
    const found = skillFile(file, yield* fs.readFileString(file));
    parses.set(file, { stamp, found });
    return found;
  }).pipe(
    Effect.catch((error) =>
      absent(error)
        ? Effect.undefined
        : Effect.as(warnOnce(warned, file, error.message), undefined),
    ),
  );

const skillsIn = (root: string, memory: Memory) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = yield* Effect.catch(fs.readDirectory(root), (error) =>
      absent(error)
        ? Effect.succeed([])
        : Effect.as(warnOnce(memory.warned, root, error.message), []),
    );
    const skills: Array<Skill> = [];
    for (const name of names.toSorted(byText)) {
      const file = path.join(root, name, "SKILL.md");
      const found = yield* parse(file, memory);
      if (found === undefined) continue;
      if (found._tag === "Broken") yield* warnOnce(memory.warned, file, found.reason);
      else memory.warned.delete(file);
      if (found._tag === "Listed") skills.push(found.skill);
    }
    return skills;
  });

export const scan = (roots: ReadonlyArray<string>, memory: Memory) =>
  Effect.gen(function* () {
    const byName = new Map<string, Skill>();
    for (const root of roots)
      for (const skill of yield* skillsIn(root, memory))
        if (!byName.has(skill.name)) byName.set(skill.name, skill);
    return [...byName.values()].toSorted((a, b) => byText(a.name, b.name));
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
