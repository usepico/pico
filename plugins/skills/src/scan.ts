import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PluginName } from "@usepico/kernel-api";
import type * as PlatformError from "effect/PlatformError";
import { type Skill, type SkillFile, skillFile } from "./skill-file.ts";

export interface Places {
  readonly cwd: string | undefined;
  readonly user: string;
  readonly homedir: string;
}

export type Warned = Map<string, string>;

type Found = Exclude<SkillFile, { readonly _tag: "Broken" }>;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const absent = (error: PlatformError.PlatformError) =>
  error.reason._tag === "NotFound" || error.reason._tag === "BadResource";

export const warnOnce = (warned: Warned, key: string, message: string) =>
  Effect.suspend(() => {
    if (warned.get(key) === message) return Effect.void;
    warned.set(key, message);
    return Effect.logWarning(message);
  });

const skipped = (file: string, reason: string) => `skipped skill ${file}: ${reason}`;

const anchored = (path: Path.Path, cwd: string | undefined, homedir: string) =>
  cwd === undefined
    ? undefined
    : cwd === "~" || cwd.startsWith("~/")
      ? path.join(homedir, cwd.slice(1))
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

export const skillRoots = ({ cwd, user, homedir }: Places) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const start = anchored(path, cwd, homedir);
    const projects = start === undefined ? [] : yield* projectDirs(start);
    return [
      ...projects.map((dir) => path.join(dir, ".agents", "skills")),
      path.join(user, "skills"),
      path.join(homedir, ".agents", "skills"),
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
        : Effect.as(warnOnce(warned, file, skipped(file, error.message)), undefined),
    ),
  );

interface Handed {
  readonly plugin: PluginName;
  readonly folder: string;
}

const skillsIn = (root: string, warned: Warned, missing?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = yield* Effect.catch(
      Effect.tap(fs.readDirectory(root), () => Effect.sync(() => warned.delete(root))),
      (error) =>
        absent(error)
          ? Effect.as(missing === undefined ? Effect.void : warnOnce(warned, root, missing), [])
          : Effect.as(warnOnce(warned, root, skipped(root, error.message)), []),
    );
    const found: Array<Found> = [];
    for (const name of names.toSorted(byText)) {
      const file = path.join(root, name, "SKILL.md");
      const parsed = yield* read(file, warned);
      if (parsed === undefined) continue;
      if (parsed._tag === "Broken") {
        yield* warnOnce(warned, file, skipped(file, parsed.reason));
        continue;
      }
      warned.delete(file);
      found.push(parsed);
    }
    return found;
  });

const nameOf = (found: Found) => (found._tag === "Listed" ? found.skill.name : found.name);

const listed = (found: ReadonlyArray<Found>): ReadonlyArray<Skill> =>
  found.flatMap((one) => (one._tag === "Listed" ? [one.skill] : []));

const bySkill = (a: Skill, b: Skill) => byText(a.name, b.name) || byText(a.path, b.path);

// The first skill of a name wins among the user's folders, and any of them, hidden or not, takes
// the name from the plugins' folders. Plugins' skills do not hide each other.
export const scan = (roots: ReadonlyArray<string>, handed: ReadonlyArray<Handed>, warned: Warned) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const byName = new Map<string, Found>();
    for (const root of roots)
      for (const found of yield* skillsIn(root, warned))
        if (!byName.has(nameOf(found))) byName.set(nameOf(found), found);
    const seen = new Set<string>();
    const brought: Array<Skill> = [];
    for (const { plugin, folder } of handed) {
      const resolved = path.resolve(folder);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      brought.push(
        ...listed(
          yield* skillsIn(
            resolved,
            warned,
            `skipped the skills folder ${resolved} of ${plugin}: it does not exist or is not a folder`,
          ),
        ).filter(({ name }) => !byName.has(name)),
      );
    }
    return [...listed([...byName.values()]), ...brought].toSorted(bySkill);
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));
