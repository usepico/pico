import { basename, dirname } from "node:path";
import { reachesIn } from "../imports/module-reaches.ts";
import type { Parsed, Resolve } from "./service-files.ts";

export const catchAllNames: ReadonlySet<string> = new Set([
  "errors",
  "utils",
  "helpers",
  "types",
  "common",
  "shared",
  "misc",
  "lib",
]);

const sourceCap = 15;

const groupSteps = `Group them in their own commit:
1. Move files that serve one concept into a directory named for it, with their tests.
2. Leave the files that package.json exports, and those several groups share, where they are.
3. Never group by length, by kind of file or into numbered parts.
Do not raise the limit or exempt a directory.`;

const sizeProblems = (sources: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...Map.groupBy(sources, dirname)]
    .filter(([, inside]) => inside.length > sourceCap)
    .map(
      ([dir, inside]) =>
        `${dir} holds ${inside.length} source files directly; a directory may hold ${sourceCap} (test files not counted).\n${groupSteps}`,
    );

const catchAllDirsOf = (path: string): ReadonlyArray<string> => {
  const names = dirname(path).split("/");
  return names.flatMap((name, at) =>
    catchAllNames.has(name) ? [names.slice(0, at + 1).join("/")] : [],
  );
};

const catchAllProblems = (sources: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(sources.flatMap(catchAllDirsOf))].map(
    (dir) =>
      `${dir}: a directory named ${basename(dir)} collects unrelated files; move each file to the directory of the concept it serves.`,
  );

const dirsWherePathsPart = (from: string, to: string): readonly [string, string] | undefined => {
  const source = dirname(from).split("/");
  const target = dirname(to).split("/");
  const at = source.findIndex((name, index) => name !== target[index]);
  const parent = source.slice(0, Math.max(at, 0));
  return parent.includes("src") || parent.includes("scripts")
    ? [source.slice(0, at + 1).join("/"), target.slice(0, at + 1).join("/")]
    : undefined;
};

const siblingProblems = (files: ReadonlyArray<Parsed>, resolve: Resolve): ReadonlyArray<string> => {
  const firstImports = new Map<string, string>();
  const problems: string[] = [];
  for (const { path, ast } of files)
    for (const { specifier, line } of reachesIn(ast)) {
      const to = resolve(path, specifier);
      const [a, b] = (to === undefined ? undefined : dirsWherePathsPart(path, to)) ?? [];
      if (a === undefined || b === undefined || firstImports.has(`${a} ${b}`)) continue;
      const own = `${path}:${line} imports ${specifier}`;
      firstImports.set(`${a} ${b}`, own);
      const other = firstImports.get(`${b} ${a}`);
      if (other !== undefined)
        problems.push(`${b} and ${a} import each other (type imports count):
  ${other}
  ${own}
Keep one direction only: move what both need into their parent directory or a directory of its own, or merge the two.`);
    }
  return problems;
};

export const directoryProblems = (
  files: ReadonlyArray<Parsed>,
  resolve: Resolve,
): ReadonlyArray<string> => {
  const sources = files.map(({ path }) => path);
  return [
    ...sizeProblems(sources),
    ...catchAllProblems(sources),
    ...siblingProblems(files, resolve),
  ];
};
