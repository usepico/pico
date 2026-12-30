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
const junkNames = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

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

// Native glob has no escape for its special characters: a character in a class matches itself, a
// "?" matches any one character, and a "{" or "}" breaks a class inside an alternation. So "{", "}"
// and "\\" become "?", and the rows that match by luck are dropped by `unitRows`.
const escaped = (path: string) =>
  Array.from(path, (char) =>
    char === "\\" || char === "{" || char === "}"
      ? "?"
      : "*?[],".includes(char)
        ? `[${char}]`
        : char,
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

// A folder holding one that is not entered cannot be globbed whole: its children are listed, and
// the ones that hold such a folder are listed in turn. The rest are globbed whole from the real
// root, so one set of ignore files applies everywhere.
const split = async (
  skip: ReadonlyArray<string>,
  root: string,
  left: () => number,
  signal: AbortSignal,
) => {
  const base: Array<Row> = [];
  const units: Array<string> = [];
  const visit = async (dir: string) => {
    const children = await globIn(
      root,
      dir === "" ? "*" : `${escaped(dir)}/*`,
      { recursive: false, timeoutMs: left() },
      signal,
      entryCap + 1,
    );
    base.push(...children);
    for (const { path, folder } of children) {
      if (!folder) continue;
      const full = `${root === "/" ? "" : root}/${path}`;
      if (skip.includes(full)) continue;
      if (skip.some((each) => inside(full, each))) await visit(path);
      else units.push(path);
    }
  };
  await visit("");
  return { base, units };
};

// Rows of the units at one shape, by as many globs as the units need. A "?" can match a name other
// than the unit's, so a row is kept once and only when it is not inside a folder that is not entered.
const unitRows = async (
  real: string,
  units: ReadonlyArray<string>,
  shape: Shape,
  end: number,
  signal: AbortSignal,
  room: number,
  skip: ReadonlyArray<string>,
) => {
  const barred = skip.map((path) => `${path.slice(real === "/" ? 1 : real.length + 1)}/`);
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
      if (seen.has(row.path) || barred.some((prefix) => row.path.startsWith(prefix))) continue;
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

const checkRoot = async (root: string, signal: AbortSignal) => {
  const info = await Bun.file(root)
    .stat()
    .catch((error: NodeJS.ErrnoException) => {
      throw new RootFailed(
        error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "unreadable",
      );
    });
  if (!info.isDirectory()) throw new RootFailed("not-a-folder");
  await globIn(root, "*", { recursive: false, timeoutMs: budgetMs }, signal, 1).catch(() => {
    signal.throwIfAborted();
    throw new RootFailed("unreadable");
  });
};

const realOf = (path: string) => realpath(path).catch(() => path);

export const walk = async (root: string, home: string, signal: AbortSignal): Promise<Listing> => {
  await checkRoot(root, signal);
  const started = performance.now();
  const left = () => Math.max(1, budgetMs - (performance.now() - started));
  const real = await realOf(root);
  const skip = notEntered(await realOf(home)).filter((path) => inside(real, path));
  let base: ReadonlyArray<Row> = [];
  let units: ReadonlyArray<string> = [""];
  let rows: ReadonlyArray<Row> = [];
  let complete = false;
  try {
    if (skip.length > 0) ({ base, units } = await split(skip, real, left, signal));
    rows = base;
    const room = entryCap - base.length;
    const whole = await unitRows(
      real,
      units,
      "whole",
      performance.now() + Math.min(fullWalkMs, left()),
      signal,
      room,
      skip,
    ).catch((error: unknown) => {
      if (error instanceof Timeout) return undefined;
      throw error;
    });
    if (whole !== undefined && whole.length <= room) {
      rows = [...base, ...whole];
      complete = skip.length === 0;
    } else {
      // Level by level, so the entries nearest the folder come first and a stop keeps them.
      const end = started + budgetMs;
      for (let below = 1; ; below++) {
        const level = await unitRows(
          real,
          units,
          { below },
          end,
          signal,
          entryCap - rows.length,
          skip,
        );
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
    if (junkNames.has(path.slice(path.lastIndexOf("/") + 1))) continue;
    const target = link ? targets.get(path) : folder;
    if (target === undefined) continue;
    paths.push(path);
    folders.push(target);
  }
  return { paths, folders, complete: complete && !missed };
};
