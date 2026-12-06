import { isDeepStrictEqual } from "node:util";
import { type ParserPlugin, parse } from "@babel/parser";
import {
  type Applied,
  decodeCatalog,
  exitCode,
  type Mutant,
  type Report,
  render,
  run,
  type Workspace,
} from "./mutate-runner.ts";

export const catalogGlobs = [
  "apps/*/test/mutants/*.ts",
  "packages/*/test/mutants/*.ts",
  "plugins/*/test/mutants/*.ts",
  "scripts/mutants/*.ts",
];

const sourceFile = /^(?:(?:apps|packages|plugins)\/[^/]+\/src|scripts)\/.+\.tsx?$/su;
const testFile = /\.test\.tsx?$/u;
const helperDir = /(?:^|\/)test\//u;

const isSource = (path: string): boolean =>
  sourceFile.test(path) &&
  !testFile.test(path) &&
  !helperDir.test(path) &&
  !catalogGlobs.some((glob) => new Bun.Glob(glob).match(path));

interface Touched {
  readonly from: string | undefined;
  readonly to: string;
}

const touched = (nameStatus: string): ReadonlyArray<Touched> => {
  const fields = nameStatus.split("\0");
  const files: Touched[] = [];
  while (fields.length > 1) {
    const [status = "", path = ""] = fields.splice(0, 2);
    if (status.startsWith("R")) files.push({ from: path, to: fields.shift() ?? "" });
    else if (status === "A" || status === "T") files.push({ from: undefined, to: path });
    else if (status !== "D") files.push({ from: path, to: path });
  }
  return files;
};

const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/u;

const addedLines = (patch: string): ReadonlyArray<number> =>
  patch.split("\n").flatMap((line) => {
    const [, start, count = "1"] = hunk.exec(line) ?? [];
    if (start === undefined) return [];
    return Array.from({ length: Number(count) }, (_, index) => Number(start) + index);
  });

const plugins = (path: string): ParserPlugin[] => [
  "typescript",
  "decorators",
  "decoratorAutoAccessors",
  "deferredImportEvaluation",
  ...(path.endsWith(".tsx") ? (["jsx"] as const) : []),
];

const nonBlank = (text: string): ReadonlySet<number> =>
  new Set(text.split("\n").flatMap((line, index) => (line.trim() === "" ? [] : [index + 1])));

const codeLines = (path: string, text: string): ReadonlySet<number> => {
  const ast = parse(text, { sourceType: "module", plugins: plugins(path) });
  const quiet = [
    ...(ast.comments ?? []),
    ...ast.program.body.filter(
      (statement) =>
        statement.type === "ImportDeclaration" ||
        statement.type === "ExportAllDeclaration" ||
        (statement.type === "ExportNamedDeclaration" && statement.source !== null),
    ),
  ];
  const chars = text.split("");
  for (const { start, end } of quiet)
    for (let at = start ?? 0; at < (end ?? 0); at++) if (chars[at] !== "\n") chars[at] = " ";
  return nonBlank(chars.join(""));
};

interface Source {
  readonly path: string;
  readonly unparsed: string | undefined;
}

const classify = (
  path: string,
  text: string,
): { readonly code: ReadonlySet<number>; readonly unparsed: string | undefined } => {
  try {
    return { code: codeLines(path, text), unparsed: undefined };
  } catch (error) {
    return { code: nonBlank(text), unparsed: String(error) };
  }
};

const changedSources = (change: Change): ReadonlyArray<Source> =>
  touched(change.nameStatus).flatMap(({ from, to: path }) => {
    if (!isSource(path)) return [];
    const text = change.read(path);
    const added =
      from === undefined
        ? text.split("\n").map((_, index) => index + 1)
        : addedLines(change.patch(from, path));
    const { code, unparsed } = classify(path, text);
    return added.some((line) => code.has(line)) ? [{ path, unparsed }] : [];
  });

export interface CatalogAt {
  readonly area: string;
  readonly head: unknown;
  readonly base: unknown;
}

const addedMutants = ({ area, head, base }: CatalogAt): ReadonlyArray<Mutant> => {
  const entries: ReadonlyArray<unknown> = Array.isArray(head) ? head : [];
  const before: ReadonlyArray<unknown> = Array.isArray(base) ? base : [];
  return decodeCatalog(area, head).filter(
    (_, index) => !before.some((entry) => isDeepStrictEqual(entry, entries[index])),
  );
};

export interface Change {
  readonly base: string;
  readonly nameStatus: string;
  readonly patch: (from: string, to: string) => string;
  readonly read: (path: string) => string;
  readonly catalogs: ReadonlyArray<CatalogAt>;
}

export type Gated =
  | { readonly kind: "dirty"; readonly files: ReadonlyArray<string> }
  | { readonly kind: "nothing" }
  | {
      readonly kind: "checked";
      readonly uncovered: ReadonlyArray<string>;
      readonly report: Report | undefined;
    };

export const gate = async (
  load: () => Promise<Change>,
  workspace: Workspace,
  applied: Applied = new Map(),
): Promise<Gated> => {
  const changes = await workspace.changes();
  if (changes.length > 0)
    return { kind: "dirty", files: changes.map(({ status, path }) => `${status} ${path}`) };
  const change = await load();
  const sources = changedSources(change);
  const mutants = change.catalogs.flatMap(addedMutants);
  if (sources.length === 0 && mutants.length === 0) return { kind: "nothing" };
  workspace.log(
    `mutate --changed ${change.base}: ${sources.length} changed source files, ${mutants.length} added or changed mutants`,
  );
  const uncovered: string[] = [];
  for (const { path, unparsed } of sources) {
    const ids = mutants.filter(({ edits: [first] }) => first?.file === path).map(({ id }) => id);
    if (ids.length === 0) uncovered.push(path);
    workspace.log(path);
    if (unparsed !== undefined)
      workspace.log(
        `  could not parse (${unparsed}), so every added non-blank line counts as code`,
      );
    for (const line of ids.length > 0 ? ids : ["no added or changed mutant"])
      workspace.log(`  ${line}`);
  }
  const report = mutants.length > 0 ? await run(mutants, workspace, applied) : undefined;
  return { kind: "checked", uncovered, report };
};

export const renderGated = (gated: Gated): ReadonlyArray<string> => {
  switch (gated.kind) {
    case "dirty":
      return render(gated);
    case "nothing":
      return [
        "mutate --changed: no source file gained code and no mutant was added or changed, so there is nothing to check",
      ];
    case "checked":
      return [
        ...(gated.uncovered.length === 0
          ? []
          : [
              `mutate --changed: ${gated.uncovered.length} source files gained code that no added or changed mutant points at:`,
              ...gated.uncovered.map((path) => `  ${path}`),
              "Add a mutant for each new or changed behavior in these files to the package's catalog (packages/<package>/test/mutants/, apps/<app>/test/mutants/, plugins/<plugin>/test/mutants/, or scripts/mutants/ for scripts), with `file` set to the source file and the test that pins the behavior as its catcher. No flag, comment or list skips a file.",
            ]),
        ...(gated.report === undefined ? [] : render(gated.report)),
      ];
  }
};

export const gatedExitCode = (gated: Gated): 0 | 1 =>
  gated.kind === "nothing" ||
  (gated.kind === "checked" &&
    gated.uncovered.length === 0 &&
    (gated.report === undefined || exitCode(gated.report) === 0))
    ? 0
    : 1;
