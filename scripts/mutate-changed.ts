import { isDeepStrictEqual } from "node:util";
import { parse } from "@babel/parser";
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

export const catalogGlobs = ["packages/*/test/mutants/*.ts", "scripts/mutants/*.ts"];

const sourceFile = /^(?:packages\/[^/]+\/src|scripts)\/.+\.tsx?$/u;
const testFile = /\.test\.tsx?$/u;
const helperDir = /(?:^|\/)test\//u;

const isSource = (path: string): boolean =>
  sourceFile.test(path) &&
  !testFile.test(path) &&
  !helperDir.test(path) &&
  !catalogGlobs.some((glob) => new Bun.Glob(glob).match(path));

const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/u;

const addedLines = (diff: string): ReadonlyMap<string, ReadonlyArray<number>> => {
  const added = new Map<string, number[]>();
  let file: string | undefined;
  let header = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) header = true;
    else if (header && line.startsWith("+++ ")) file = line.slice(4);
    else if (line.startsWith("@@")) {
      header = false;
      const [, start, count = "1"] = hunk.exec(line) ?? [];
      if (file === undefined || start === undefined) continue;
      const lines = Array.from({ length: Number(count) }, (_, index) => Number(start) + index);
      added.set(file, [...(added.get(file) ?? []), ...lines]);
    }
  }
  return added;
};

const runtimeLines = (path: string, text: string): ReadonlySet<number> => {
  const ast = parse(text, {
    sourceType: "module",
    plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  });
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
  return new Set(
    chars
      .join("")
      .split("\n")
      .flatMap((line, index) => (line.trim() === "" ? [] : [index + 1])),
  );
};

const changedSources = (diff: string, read: (path: string) => string): ReadonlyArray<string> =>
  [...addedLines(diff)].flatMap(([path, lines]) => {
    if (!isSource(path)) return [];
    const runtime = runtimeLines(path, read(path));
    return lines.some((line) => runtime.has(line)) ? [path] : [];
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
  readonly diff: string;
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
  change: Change,
  workspace: Workspace,
  applied: Applied = new Map(),
): Promise<Gated> => {
  const changes = await workspace.changes();
  if (changes.length > 0)
    return { kind: "dirty", files: changes.map(({ status, path }) => `${status} ${path}`) };
  const sources = changedSources(change.diff, change.read);
  const mutants = change.catalogs.flatMap(addedMutants);
  if (sources.length === 0 && mutants.length === 0) return { kind: "nothing" };
  workspace.log(
    `mutate --changed ${change.base}: ${sources.length} changed source files, ${mutants.length} added or changed mutants`,
  );
  const uncovered: string[] = [];
  for (const path of sources) {
    const ids = mutants.filter(({ edits: [first] }) => first?.file === path).map(({ id }) => id);
    if (ids.length === 0) uncovered.push(path);
    workspace.log(path);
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
              "Add a mutant for each new or changed behavior in these files to the package's catalog (packages/<package>/test/mutants/, or scripts/mutants/ for scripts), with `file` set to the source file and the test that pins the behavior as its catcher. No flag, comment or list skips a file.",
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
