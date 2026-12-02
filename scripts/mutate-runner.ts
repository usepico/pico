import * as Schema from "effect/Schema";
import {
  baselineKey,
  CatalogCatcher,
  type Catcher,
  catcherProblems,
  type Files,
  fromCatalog,
  type Verdict,
} from "./mutate-catchers.ts";

const Edit = Schema.Struct({
  file: Schema.optionalKey(Schema.NonEmptyString),
  find: Schema.NonEmptyString,
  replace: Schema.String,
});

const Catalog = Schema.Array(
  Schema.Struct({
    id: Schema.NonEmptyString,
    file: Schema.NonEmptyString,
    find: Schema.NonEmptyString,
    replace: Schema.String,
    also: Schema.optionalKey(Schema.Array(Edit)),
    catcher: CatalogCatcher,
  }),
);
const decode = Schema.decodeUnknownSync(Catalog, { onExcessProperty: "error" });

export interface Mutant {
  readonly area: string;
  readonly id: string;
  readonly edits: ReadonlyArray<{
    readonly file: string;
    readonly find: string;
    readonly replace: string;
  }>;
  readonly catcher: Catcher;
}

export const decodeCatalog = (area: string, catalog: unknown): ReadonlyArray<Mutant> =>
  decode(catalog).map(({ id, file, find, replace, also = [], catcher }) => ({
    area,
    id,
    edits: [{ file, find, replace }, ...also.map((edit) => ({ ...edit, file: edit.file ?? file }))],
    catcher: fromCatalog(catcher),
  }));

export interface Workspace extends Files {
  readonly changes: () => Promise<
    ReadonlyArray<{ readonly status: string; readonly path: string }>
  >;
  readonly write: (file: string, text: string) => void;
  readonly run: (catcher: Catcher) => Promise<Verdict>;
  readonly log: (line: string) => void;
  readonly now: () => number;
}

export type Outcome = "caught" | "survived" | "error";

type Results = ReadonlyArray<{ readonly mutant: Mutant; readonly outcome: Outcome }>;

export type Report =
  | { readonly kind: "dirty"; readonly files: ReadonlyArray<string> }
  | { readonly kind: "stale"; readonly problems: ReadonlyArray<string> }
  | { readonly kind: "checked"; readonly mutants: number }
  | {
      readonly kind: "baseline";
      readonly failures: ReadonlyArray<{ readonly catcher: string; readonly verdict: Verdict }>;
    }
  | {
      readonly kind: "interfered";
      readonly files: ReadonlyArray<string>;
      readonly results: Results;
    }
  | { readonly kind: "ran"; readonly results: Results };

const occurrences = (text: string, find: string): number => {
  let count = 0;
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + 1)) count++;
  return count;
};

const firstLine = (text: string): string => text.split("\n")[0] ?? "";

export type Applied = Map<string, { readonly original: string; readonly mutated: string }>;

const plan = (
  mutant: Mutant,
  { read, exists }: Files,
): { readonly applied?: Applied; readonly problems: ReadonlyArray<string> } => {
  const applied: Applied = new Map();
  const problems: string[] = [];
  for (const { file, find, replace } of mutant.edits) {
    const original = applied.get(file)?.original ?? read(file);
    if (original === undefined) {
      problems.push(`${mutant.id}: ${file} does not exist`);
      continue;
    }
    const current = applied.get(file)?.mutated ?? original;
    const found = occurrences(original, find);
    if (found !== 1 || occurrences(current, find) !== 1)
      problems.push(
        `${mutant.id}: find matches ${found} times in ${file}, not once: ${JSON.stringify(firstLine(find))}`,
      );
    else if (find === replace) problems.push(`${mutant.id}: replace equals find in ${file}`);
    else {
      const at = current.indexOf(find);
      applied.set(file, {
        original,
        mutated: current.slice(0, at) + replace + current.slice(at + find.length),
      });
    }
  }
  problems.push(
    ...catcherProblems(mutant.catcher, { read, exists }).map(
      (problem) => `${mutant.id}: ${problem}`,
    ),
  );
  return problems.length > 0 ? { problems } : { applied, problems };
};

export const check = (mutants: ReadonlyArray<Mutant>, files: Files): Report => {
  const ids = new Set<string>();
  const problems: string[] = [];
  for (const mutant of mutants) {
    if (ids.has(mutant.id)) problems.push(`${mutant.id}: two mutants have this id`);
    ids.add(mutant.id);
    problems.push(...plan(mutant, files).problems);
  }
  return problems.length > 0
    ? { kind: "stale", problems }
    : { kind: "checked", mutants: mutants.length };
};

export const restore = (
  applied: Applied,
  files: Pick<Workspace, "read" | "write">,
): ReadonlyArray<string> => {
  const left = [...applied].flatMap(([file, { original, mutated }]) => {
    try {
      if (files.read(file) !== mutated)
        return [`${file} changed while its mutant ran; mutate left it as found`];
      files.write(file, original);
      return [];
    } catch (error) {
      return [`${file} may still hold its mutant, because restoring it failed: ${String(error)}`];
    }
  });
  applied.clear();
  return left;
};

const outcomeOf = (verdict: Verdict): Outcome =>
  verdict.kind === "failed" ? "caught" : verdict.kind === "passed" ? "survived" : "error";

const detailOf = (verdict: Verdict): string =>
  verdict.kind === "failed" || verdict.kind === "broken"
    ? verdict.detail
    : verdict.kind === "empty"
      ? "the title pattern matched no test"
      : "every test passed";

const statusLines = (changes: Awaited<ReturnType<Workspace["changes"]>>) =>
  changes.map(({ status, path }) => `${status} ${path}`);

export const run = async (
  mutants: ReadonlyArray<Mutant>,
  workspace: Workspace,
  applied: Applied = new Map(),
): Promise<Report> => {
  const started = workspace.now();
  const seconds = (since: number) => `${((workspace.now() - since) / 1000).toFixed(1)}s`;
  const changes = await workspace.changes();
  if (changes.length > 0) return { kind: "dirty", files: statusLines(changes) };
  const checked = check(mutants, workspace);
  if (checked.kind === "stale") return checked;
  const areas = Map.groupBy(mutants, (mutant) => mutant.area);

  const failures: { readonly catcher: string; readonly verdict: Verdict }[] = [];
  for (const [area, ofArea] of areas) {
    const began = workspace.now();
    const catchers = new Map(ofArea.map(({ catcher }) => [baselineKey(catcher), catcher]));
    let passed = 0;
    for (const [label, catcher] of catchers) {
      const verdict = await workspace.run(catcher);
      if (verdict.kind === "passed") passed++;
      else failures.push({ catcher: label, verdict });
    }
    workspace.log(
      `baseline ${area}: ${passed} of ${catchers.size} catchers pass, ${seconds(began)}`,
    );
  }
  if (failures.length > 0) return { kind: "baseline", failures };

  const results: { readonly mutant: Mutant; readonly outcome: Outcome }[] = [];
  for (const [area, ofArea] of areas) {
    const began = workspace.now();
    for (const mutant of ofArea) {
      const changed = await workspace.changes();
      if (changed.length > 0) return { kind: "interfered", files: statusLines(changed), results };
      const planned = plan(mutant, workspace);
      if (planned.applied === undefined) return { kind: "stale", problems: planned.problems };
      let verdict: Verdict;
      let left: ReadonlyArray<string>;
      try {
        for (const [file, edit] of planned.applied) {
          applied.set(file, edit);
          workspace.write(file, edit.mutated);
        }
        verdict = await workspace.run(mutant.catcher);
      } finally {
        left = restore(applied, workspace);
      }
      if (left.length > 0) return { kind: "interfered", files: left, results };
      const outcome = outcomeOf(verdict);
      results.push({ mutant, outcome });
      workspace.log(
        `${outcome.padEnd(9)}${mutant.id}  (${firstLine(detailOf(verdict)).slice(0, 160)})`,
      );
    }
    const count = (outcome: Outcome) =>
      results.filter((result) => result.mutant.area === area && result.outcome === outcome).length;
    workspace.log(
      `${area}: ${ofArea.length} mutants, ${count("caught")} caught, ${count("survived")} survived, ${count("error")} errors, ${seconds(began)}`,
    );
  }
  const after = await workspace.changes();
  if (after.length > 0) return { kind: "interfered", files: statusLines(after), results };
  workspace.log(`total: ${mutants.length} mutants, ${seconds(started)}`);
  return { kind: "ran", results };
};

export const render = (report: Report): ReadonlyArray<string> => {
  switch (report.kind) {
    case "dirty":
      return [
        "mutate: the working tree has changes, so a run would not test a commit. A run killed mid-mutant leaves its mutant in place. Restore or commit each file, then rerun:",
        ...report.files.map((file) => `  ${file}`),
        "Restore a file with: git restore -- <file>",
      ];
    case "stale":
      return [
        "mutate: the catalogs do not match the source; update each mutant's find (and its catcher) to the code as it is now:",
        ...report.problems.map((problem) => `  ${problem}`),
      ];
    case "checked":
      return [`mutate --check: each find of ${report.mutants} mutants matches once`];
    case "baseline":
      return [
        "mutate: a catcher fails on the unmutated tree, so it cannot show that it catches a mutant:",
        ...report.failures.map(
          ({ catcher, verdict }) =>
            `  ${catcher}: ${verdict.kind}: ${firstLine(detailOf(verdict))}`,
        ),
      ];
    case "interfered":
      return [
        `mutate: stopped after ${report.results.length} mutants and proves nothing, because the working tree changed under it or a file could not be restored. It restored only the files that still held its own mutant. Check each file, then rerun:`,
        ...report.files.map((file) => `  ${file}`),
      ];
    case "ran": {
      const missed = report.results.filter(({ outcome }) => outcome !== "caught");
      return missed.length === 0
        ? [`all ${report.results.length} mutants caught`]
        : [
            `${missed.length} of ${report.results.length} mutants not caught:`,
            ...missed.map(({ mutant, outcome }) => `  ${outcome}: ${mutant.id}`),
          ];
    }
  }
};

export const exitCode = (report: Report): 0 | 1 =>
  report.kind === "checked" ||
  (report.kind === "ran" && report.results.every(({ outcome }) => outcome === "caught"))
    ? 0
    : 1;
