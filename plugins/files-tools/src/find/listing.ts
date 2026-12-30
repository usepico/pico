import { entryCap } from "../limits.ts";
import { natives } from "../natives.ts";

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

const relative = (root: string, path: string) =>
  path === root ? "" : `${path.slice(root === "/" ? 1 : root.length + 1)}/`;

interface Row {
  readonly path: string;
  readonly folder: boolean;
  readonly link: boolean;
}

const globIn = async (
  dir: string,
  prefix: string,
  options: { readonly pattern: string; readonly recursive: boolean; readonly timeoutMs?: number },
  signal: AbortSignal,
  maxResults: number,
): Promise<ReadonlyArray<Row>> => {
  const { matches } = await natives().glob({
    path: dir,
    hidden: true,
    gitignore: true,
    followLinks: false,
    maxResults,
    signal,
    ...options,
  });
  return matches.map(({ path, fileType }) => ({
    path: prefix + path,
    folder: fileType === 2,
    link: fileType === 3,
  }));
};

const depthPattern = (depth: number) =>
  `{${Array.from({ length: depth }, (_, i) => Array.from({ length: i + 1 }, () => "*").join("/")).join(",")}}`;

class Over extends Error {}

// A folder holding one that is not entered cannot be globbed whole: its children are globbed one by
// one, and the ones that hold such a folder are split again. The rows of a split folder stay, so the
// folders that are not entered still show.
const split = async (root: string, skip: ReadonlyArray<string>, signal: AbortSignal) => {
  const rows: Array<Row> = [];
  const units: Array<string> = [];
  const visit = async (dir: string) => {
    const prefix = relative(root, dir);
    const children = await globIn(
      dir,
      prefix,
      { pattern: "*", recursive: false },
      signal,
      entryCap + 1,
    );
    rows.push(...children);
    for (const child of children) {
      if (!child.folder) continue;
      const path = `${root === "/" ? "" : root}/${child.path}`;
      if (skip.includes(path)) continue;
      if (skip.some((each) => inside(path, each))) await visit(path);
      else units.push(path);
    }
  };
  await visit(root);
  return { rows, units };
};

const rowsOf = async (
  root: string,
  units: ReadonlyArray<string>,
  base: ReadonlyArray<Row>,
  options: { readonly pattern: string; readonly recursive: boolean; readonly timeoutMs: number },
  signal: AbortSignal,
) => {
  const out: Array<Row> = [...base];
  for (const unit of units) {
    const prefix = relative(root, unit);
    const found = await globIn(unit, prefix, options, signal, entryCap + 1 - out.length);
    out.push(...found);
    if (out.length > entryCap) throw new Over();
  }
  return out;
};

const linkTargets = async (root: string, rows: ReadonlyArray<Row>, signal: AbortSignal) => {
  const links = rows.filter((row) => row.link);
  const targets = new Map<string, boolean | undefined>();
  for (let from = 0; from < links.length; from += 64) {
    signal.throwIfAborted();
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
  return targets;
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
  await globIn(root, "", { pattern: "*", recursive: false }, signal, 1).catch(() => {
    signal.throwIfAborted();
    throw new RootFailed("unreadable");
  });
};

export const walk = async (root: string, home: string, signal: AbortSignal): Promise<Listing> => {
  await checkRoot(root, signal);
  const started = performance.now();
  const left = () => Math.max(1, budgetMs - (performance.now() - started));
  const skip = notEntered(home).filter((path) => inside(root, path));
  let rows: ReadonlyArray<Row> | undefined;
  let complete = false;
  let units: ReadonlyArray<string> = [root];
  let base: ReadonlyArray<Row> = [];
  if (skip.length > 0) ({ rows: base, units } = await split(root, skip, signal));
  else {
    try {
      rows = await rowsOf(
        root,
        units,
        base,
        { pattern: "**/*", recursive: true, timeoutMs: fullWalkMs },
        signal,
      );
      complete = true;
    } catch (error) {
      if (!(error instanceof Over) && !String(error).includes("Timeout")) throw error;
    }
  }
  if (rows === undefined) {
    let previous = base.length - 1;
    for (const depth of depthRounds) {
      try {
        const found = await rowsOf(
          root,
          units,
          base,
          { pattern: depthPattern(depth), recursive: false, timeoutMs: left() },
          signal,
        );
        rows = found;
        if (found.length === previous) {
          complete = skip.length === 0;
          break;
        }
        previous = found.length;
      } catch (error) {
        if (!(error instanceof Over) && !String(error).includes("Timeout")) throw error;
        break;
      }
    }
  }
  const all = rows ?? base;
  const targets = await linkTargets(root, all, signal);
  const paths: Array<string> = [];
  const folders: Array<boolean> = [];
  for (const { path, folder, link } of all) {
    if (junkNames.has(path.slice(path.lastIndexOf("/") + 1))) continue;
    const target = link ? targets.get(path) : folder;
    if (target === undefined) continue;
    paths.push(path);
    folders.push(target);
  }
  return { paths, folders, complete };
};
