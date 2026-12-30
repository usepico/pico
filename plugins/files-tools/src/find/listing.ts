// oxlint-disable import/no-nodejs-modules -- walk runs as a promise beside the native glob, so it resolves links with node:fs.
// @effect-diagnostics nodeBuiltinImport:off
import { entryCap } from "../limits.ts";
import { realpath } from "node:fs/promises";
import { glob } from "../natives.ts";

const fullWalkMs = 1500;
const budgetMs = 3000;

const homeProtected = [
  "Library",
  "Desktop",
  "Documents",
  "Downloads",
  "Movies",
  "Music",
  "Pictures",
  "Public",
];
const systemTrees = ["/System", "/Volumes", "/dev", "/proc", "/sys", "/private", "/cores"];
const junk = /(?:^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)(?:\/|$)/u;

export interface Listing {
  readonly paths: ReadonlyArray<string>;
  readonly folders: ReadonlyArray<boolean>;
  readonly complete: boolean;
}

export type RootProblem = "missing" | "not-a-folder" | "unreadable";

export class RootFailed extends Error {
  readonly problem: RootProblem;
  constructor(problem: RootProblem) {
    super(problem);
    this.problem = problem;
  }
}

const notEntered = (home: string) => [
  ...homeProtected.map((name) => `${home}/${name}`),
  ...systemTrees,
];

const inside = (root: string, path: string) => path.startsWith(root === "/" ? "/" : `${root}/`);

interface Row {
  readonly path: string;
  readonly folder: boolean;
  readonly link: boolean;
}

class Timeout extends Error {}

const globIn = async (
  root: string,
  pattern: string,
  options: { readonly recursive: boolean; readonly timeoutMs: number },
  signal: AbortSignal,
  maxResults: number,
): Promise<ReadonlyArray<Row>> => {
  const { matches } = await glob({
    path: root,
    pattern,
    hidden: true,
    gitignore: true,
    followLinks: false,
    maxResults,
    signal,
    ...options,
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    throw String(error).includes("Timeout") ? new Timeout() : error;
  });
  return matches.map(({ path, fileType }) => ({
    path,
    folder: fileType === 2,
    link: fileType === 3,
  }));
};

// Native glob has no escape for its special characters, so a character goes in a class, where it
// matches itself: "*", "?", "[", "]" and "," each alone, and "{" and "}" together, so that "a[{}]b"
// also matches "a}b", and `unitRows` keeps a row once. A backslash has no exact form: native
// matches no name against a pattern with one, so such a folder is not entered.
const hasBrace = (path: string) => /[{}]/u.test(path);

const escaped = (path: string) =>
  Array.from(path, (char) =>
    char === "{" || char === "}" ? "[{}]" : "*?[],".includes(char) ? `[${char}]` : char,
  ).join("");

// Native refuses a pattern of about 300 alternatives.
const alternativesPerGlob = 100;

type Shape = { readonly below: number } | "whole";

const unitPattern = (unit: string, shape: Shape) => {
  const at = unit === "" ? "" : `${escaped(unit)}/`;
  return shape === "whole"
    ? unit === ""
      ? "**/*"
      : `${at}**`
    : `${at}${"*/".repeat(shape.below - 1)}*`;
};

// A folder holding one that is not entered cannot be globbed whole: its children are listed into
// `base`, and the ones that hold such a folder are listed in turn. The rest become `units`, globbed
// whole from the real root, so one set of ignore files applies everywhere. `base` and `units` are
// filled as it goes, so a timeout leaves what was listed. A folder with a brace in its name stays a
// row when it holds one not entered, and when it lies beside one that does, because the pattern for
// its name would open that one too. Such a list is never complete.
const split = async (
  skip: ReadonlyArray<string>,
  root: string,
  left: () => number,
  signal: AbortSignal,
  base: Array<Row>,
  units: Array<string>,
) => {
  const visit = async (dir: string) => {
    const children = await globIn(
      root,
      dir === "" ? "*" : `${escaped(dir)}/*`,
      { recursive: false, timeoutMs: left() },
      signal,
      entryCap + 1,
    );
    base.push(...children);
    if (base.length > entryCap) base.length = entryCap;
    const holders = children.filter(
      ({ path, folder }) =>
        folder && skip.some((each) => inside(`${root === "/" ? "" : root}/${path}`, each)),
    );
    const braced = holders.some(({ path }) => hasBrace(path));
    for (const { path, folder } of children) {
      if (!folder) continue;
      const full = `${root === "/" ? "" : root}/${path}`;
      if (skip.includes(full)) continue;
      const holder = holders.some((each) => each.path === path);
      if (holder ? hasBrace(path) : braced && hasBrace(path)) continue;
      if (holder) await visit(path);
      else units.push(path);
    }
  };
  await visit("");
};

// Rows of the units at one shape, by as many globs as the units need, at most `room` and one more,
// which tells the caller there were more. A brace in a name can match a name that differs in the
// other brace, so a row is kept once.
const unitRows = async (
  real: string,
  units: ReadonlyArray<string>,
  shape: Shape,
  end: number,
  signal: AbortSignal,
  room: number,
) => {
  const seen = new Set<string>();
  const rows: Array<Row> = [];
  for (let from = 0; from < units.length; from += alternativesPerGlob) {
    const patterns = units
      .slice(from, from + alternativesPerGlob)
      .map((unit) => unitPattern(unit, shape));
    const left = end - performance.now();
    if (left <= 0) throw new Timeout();
    const found = await globIn(
      real,
      patterns.length === 1 ? (patterns[0] ?? "") : `{${patterns.join(",")}}`,
      { recursive: shape === "whole", timeoutMs: left },
      signal,
      room + 1,
    );
    for (const row of found) {
      if (seen.has(row.path)) continue;
      seen.add(row.path);
      rows.push(row);
    }
    if (rows.length > room) break;
  }
  return rows;
};

const linkTargets = async (
  root: string,
  rows: ReadonlyArray<Row>,
  left: () => number,
  signal: AbortSignal,
) => {
  const links = rows.filter((row) => row.link);
  const targets = new Map<string, boolean | undefined>();
  let missed = false;
  for (let from = 0; from < links.length; from += 64) {
    signal.throwIfAborted();
    if (left() <= 1) {
      missed = true;
      break;
    }
    await Promise.all(
      links.slice(from, from + 64).map(async ({ path }) => {
        targets.set(
          path,
          await Bun.file(`${root === "/" ? "" : root}/${path}`)
            .stat()
            .then(
              (info) => info.isDirectory(),
              () => undefined,
            ),
        );
      }),
    );
  }
  return { targets, missed };
};

const checkRoot = async (root: string, left: () => number, signal: AbortSignal) => {
  const info = await Bun.file(root)
    .stat()
    .catch((error: NodeJS.ErrnoException) => {
      throw new RootFailed(
        error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "unreadable",
      );
    });
  if (!info.isDirectory()) throw new RootFailed("not-a-folder");
  await globIn(root, "*", { recursive: false, timeoutMs: left() }, signal, 1).catch(() => {
    signal.throwIfAborted();
    throw new RootFailed("unreadable");
  });
};

const realOf = (path: string) => realpath(path).catch(() => path);

export const walk = async (root: string, home: string, signal: AbortSignal): Promise<Listing> => {
  const started = performance.now();
  const left = () => Math.max(1, budgetMs - (performance.now() - started));
  await checkRoot(root, left, signal);
  const real = await realOf(root);
  const skip = notEntered(await realOf(home)).filter((path) => inside(real, path));
  const base: Array<Row> = [];
  const units: Array<string> = skip.length > 0 ? [] : [""];
  let rows: ReadonlyArray<Row> = base;
  let complete = false;
  try {
    if (skip.length > 0) await split(skip, real, left, signal, base, units);
    const room = entryCap - base.length;
    const together = await unitRows(
      real,
      units,
      "whole",
      performance.now() + Math.min(fullWalkMs, left()),
      signal,
      room,
    ).catch((error: unknown) => {
      if (error instanceof Timeout) return undefined;
      throw error;
    });
    if (together !== undefined && together.length <= room) {
      rows = [...base, ...together];
      complete = skip.length === 0;
    } else {
      // Level by level, so the entries nearest the folder come first and a stop keeps them.
      const end = started + budgetMs;
      for (let below = 1; ; below++) {
        const level = await unitRows(real, units, { below }, end, signal, entryCap - rows.length);
        if (level.length === 0) {
          complete = skip.length === 0;
          break;
        }
        const space = entryCap - rows.length;
        rows = [...rows, ...level.slice(0, space)];
        if (level.length > space) break;
      }
    }
  } catch (error) {
    if (!(error instanceof Timeout)) throw error;
  }
  const all = rows;
  const { targets, missed } = await linkTargets(real, all, left, signal);
  const paths: Array<string> = [];
  const folders: Array<boolean> = [];
  for (const { path, folder, link } of all) {
    if (junk.test(path)) continue;
    const target = link ? targets.get(path) : folder;
    if (target === undefined) continue;
    paths.push(path);
    folders.push(target);
  }
  return { paths, folders, complete: complete && !missed };
};
