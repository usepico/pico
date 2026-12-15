import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import { type Skill, type SkillFile, skillFile } from "./skill-file.ts";

export interface Places {
  readonly cwd: string;
  readonly home: string;
  readonly userSkills: string | undefined;
}

export type Warned = Map<string, string>;

type Found = Exclude<SkillFile, { readonly _tag: "Broken" }>;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const absent = (error: PlatformError.PlatformError) =>
  error.reason._tag === "NotFound" || error.reason._tag === "BadResource";

const warnOnce = (warned: Warned, path: string, reason: string) =>
  Effect.suspend(() => {
    if (warned.get(path) === reason) return Effect.void;
    warned.set(path, reason);
    return Effect.logWarning(`skipped skill ${path}: ${reason}`);
  });

const anchored = (path: Path.Path, cwd: string, home: string) =>
  cwd === "~" || cwd.startsWith("~/")
    ? path.join(home, cwd.slice(1))
    : path.isAbsolute(cwd)
      ? path.normalize(cwd)
      : undefined;

const projectDirs = (start: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const walked: Array<string> = [];
    for (let dir = start; ; dir = path.dirname(dir)) {
      walked.push(dir);
      if (yield* Effect.orElseSucceed(fs.exists(path.join(dir, ".git")), () => false))
        return walked;
      if (path.dirname(dir) === dir) return [start];
    }
  });

export const skillRoots = ({ cwd, home, userSkills }: Places) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const start = anchored(path, cwd, home);
    const projects = start === undefined ? [] : yield* projectDirs(start);
    return [
      ...projects.map((dir) => path.join(dir, ".agents", "skills")),
      ...(userSkills === undefined ? [] : [userSkills]),
      path.join(home, ".agents", "skills"),
    ];
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));

const read = (file: string, warned: Warned) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return skillFile(file, yield* fs.readFileString(file));
  }).pipe(
    Effect.catch((error) =>
      absent(error)
        ? Effect.undefined
        : Effect.as(warnOnce(warned, file, error.message), undefined),
    ),
  );

const skillsIn = (root: string, warned: Warned) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = yield* Effect.catch(fs.readDirectory(root), (error) =>
      absent(error) ? Effect.succeed([]) : Effect.as(warnOnce(warned, root, error.message), []),
    );
    const found: Array<Found> = [];
    for (const name of names.toSorted(byText)) {
      const file = path.join(root, name, "SKILL.md");
      const parsed = yield* read(file, warned);
      if (parsed === undefined) continue;
      if (parsed._tag === "Broken") {
        yield* warnOnce(warned, file, parsed.reason);
        continue;
      }
      warned.delete(file);
      found.push(parsed);
    }
    return found;
  });

const nameOf = (found: Found) => (found._tag === "Listed" ? found.skill.name : found.name);

export const scan = (roots: ReadonlyArray<string>, warned: Warned) =>
  Effect.gen(function* () {
    const byName = new Map<string, Found>();
    for (const root of roots)
      for (const found of yield* skillsIn(root, warned))
        if (!byName.has(nameOf(found))) byName.set(nameOf(found), found);
    return [...byName.values()]
      .flatMap((found): ReadonlyArray<Skill> => (found._tag === "Listed" ? [found.skill] : []))
      .toSorted((a, b) => byText(a.name, b.name));
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
