import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

const git = (root: string, args: ReadonlyArray<string>): Buffer => {
  const run = spawnSync("git", args, { cwd: root, maxBuffer: 1024 ** 3 });
  if (run.status !== 0)
    throw new Error(
      `git ${args.join(" ")} failed: ${run.error?.message ?? run.stderr.toString().trim()}`,
    );
  return run.stdout;
};

// git lists an untracked nested repository as its directory, whose files it does not look into.
const nestedFiles = (top: string, dir: string): ReadonlyArray<string> =>
  readdirSync(join(top, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.name === ".git"
      ? []
      : entry.isDirectory()
        ? nestedFiles(top, `${dir}${entry.name}/`)
        : entry.isFile() || entry.isSymbolicLink()
          ? [`${dir}${entry.name}`]
          : [],
  );

const listed = (top: string, args: ReadonlyArray<string>) =>
  git(top, ["ls-files", "-z", ...args])
    .toString()
    .split("\0")
    .filter((path) => path !== "")
    .flatMap((path) => (path.endsWith("/") ? nestedFiles(top, path) : [path]));

// git's files and those it would add, without what an install put into a nested repository.
export const checkoutFiles = (root: string): ReadonlyArray<string> =>
  listed(root, ["--cached", "--others", "--exclude-standard"]).filter(
    (path) => !path.split("/").includes("node_modules") && existsSync(join(root, path)),
  );

const realPathOf = (path: string): string =>
  existsSync(path) ? realpathSync(path) : join(realPathOf(dirname(path)), basename(path));

// Why nothing may be written into dir while root is read, if git would count it as a change of root.
export const countedAsChange = (root: string, dir: string): string | undefined => {
  const top = realpathSync(root);
  const path = relative(top, realPathOf(dir));
  if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined;
  const ignored = spawnSync("git", ["check-ignore", "--quiet", "--", `${path}/`], { cwd: top });
  return ignored.status === 0
    ? undefined
    : `${dir} is inside the checkout ${root} and git does not ignore it, so a build there would count as a change of the checkout; use a directory outside it, or add this one to .gitignore`;
};

interface Worktree {
  readonly mode: string;
  readonly content: Buffer;
}

const worktreeOf = (top: string, path: string): Worktree | undefined => {
  const file = join(top, path);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info === undefined) return undefined;
  if (info.isSymbolicLink()) return { mode: "120000", content: Buffer.from(readlinkSync(file)) };
  if (info.isDirectory()) return { mode: "040000", content: Buffer.alloc(0) };
  return { mode: (info.mode & 0o111) !== 0 ? "100755" : "100644", content: readFileSync(file) };
};

const blobOf = (content: Buffer) =>
  createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

const stateOf = (top: string, path: string): string | undefined => {
  const now = worktreeOf(top, path);
  return now === undefined ? undefined : `${now.mode} ${blobOf(now.content)}`;
};

const flaggedPaths = (top: string): ReadonlyArray<string> =>
  git(top, ["ls-files", "-v", "-z"])
    .toString()
    .split("\0")
    .flatMap((line) => /^(?:S|[a-z]) (.+)$/su.exec(line)?.[1] ?? []);

// Each candidate is compared with the commit, never the index. diff-index lists a file whose stat
// changed but whose content did not, and trusts the index for a file marked skip-worktree or
// assume-unchanged, so those files are candidates too.
const trackedChanges = (top: string): ReadonlyArray<string> => {
  const committed = new Map<string, string | undefined>();
  const fields = git(top, ["diff-index", "-z", "HEAD"]).toString().split("\0");
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [mode, , blob] = (fields[index] ?? "").slice(1).split(" ");
    committed.set(fields[index + 1] ?? "", mode === "000000" ? undefined : `${mode} ${blob}`);
  }
  const flagged = flaggedPaths(top);
  if (flagged.length > 0) {
    for (const path of flagged) committed.set(path, undefined);
    const tree = git(top, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]).toString();
    for (const line of tree.split("\0")) {
      const [, mode, blob, path] = /^(\d+) \w+ ([0-9a-f]+)\t(.+)$/su.exec(line) ?? [];
      if (path !== undefined && committed.has(path)) committed.set(path, `${mode} ${blob}`);
    }
  }
  return [...committed].filter(([path, was]) => stateOf(top, path) !== was).map(([path]) => path);
};

// A dirty build is named by a hash of the working tree's paths that differ from the commit and their
// content there, so the same tree always builds the same name, staged or not, and different trees
// never share one. diff-index is plumbing: unlike git diff and git status, it never rewrites the index.
const changesOf = (root: string) => {
  const top = git(root, ["rev-parse", "--show-toplevel"]).toString().trim();
  const untracked = listed(top, ["--others", "--exclude-standard", "--full-name"]);
  const paths = [...new Set([...trackedChanges(top), ...untracked])].toSorted();
  if (paths.length === 0) return undefined;
  const hash = createHash("sha256");
  for (const path of paths) {
    const now = worktreeOf(top, path);
    if (now === undefined) hash.update(`\0${path}\0deleted\0`);
    else hash.update(`\0${path}\0${now.mode}\0${now.content.length}\0`).update(now.content);
  }
  return hash.digest("hex").slice(0, 12);
};

export const releaseVersion = (root: string): string => {
  const sha = git(root, ["rev-parse", "HEAD"]).toString().trim().slice(0, 12);
  const changes = changesOf(root);
  return changes === undefined ? sha : `${sha}-dirty-${changes}`;
};
