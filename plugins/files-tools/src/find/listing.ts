// oxlint-disable import/no-nodejs-modules -- walk runs as a promise beside the native glob, so it resolves links with node:fs.
// @effect-diagnostics nodeBuiltinImport:off
import { entryCap } from "../limits.ts";
import { realpath } from "node:fs/promises";
import { glob } from "../natives.ts";

const fullWalkMs = 1500;
const budgetMs = 3000;
const depthRounds = [1, 2, 4, 8, 16, 32];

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

const unitPattern = (units: ReadonlyArray<string>, depth: number | undefined) => {
  const alternatives = units.flatMap((unit) => {
    const at = unit === "" ? "" : `${unit}/`;
    return depth === undefined
      ? [unit === "" ? "**/*" : `${at}**`]
      : Array.from({ length: depth }, (_, level) => `${at}${"*/".repeat(level)}*`);
  });
  return alternatives.length === 0
    ? undefined
    : alternatives.length === 1
      ? alternatives[0]
      : `{${alternatives.join(",")}}`;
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
      dir === "" ? "*" : `${dir}/*`,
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

const depthOf = (path: string) => path.split("/").length;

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
  let rows: ReadonlyArray<Row> | undefined;
  let complete = false;
  try {
    if (skip.length > 0) ({ base, units } = await split(skip, real, left, signal));
    const room = entryCap + 1 - base.length;
    const whole = unitPattern(units, undefined);
    const found =
      whole === undefined
        ? []
        : await globIn(
            real,
            whole,
            { recursive: true, timeoutMs: Math.min(fullWalkMs, left()) },
            signal,
            room,
          ).catch((error: unknown) => {
            if (error instanceof Timeout) return undefined;
            throw error;
          });
    if (found !== undefined && base.length + found.length <= entryCap) {
      rows = [...base, ...found];
      complete = skip.length === 0;
    } else {
      rows = base;
      let previous = -1;
      for (const depth of depthRounds) {
        const pattern = unitPattern(units, depth);
        if (pattern === undefined) {
          complete = skip.length === 0;
          break;
        }
        const round = await globIn(
          real,
          pattern,
          { recursive: false, timeoutMs: left() },
          signal,
          entryCap + 1 - base.length,
        );
        const all = [...base, ...round];
        if (all.length > entryCap) {
          rows = all.toSorted((a, b) => depthOf(a.path) - depthOf(b.path)).slice(0, entryCap);
          break;
        }
        rows = all;
        if (all.length === previous) {
          complete = skip.length === 0;
          break;
        }
        previous = all.length;
      }
    }
  } catch (error) {
    if (!(error instanceof Timeout)) throw error;
  }
  const all = rows ?? base;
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
