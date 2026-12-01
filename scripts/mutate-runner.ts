import * as Schema from "effect/Schema";

const Edit = Schema.Struct({
  file: Schema.optionalKey(Schema.NonEmptyString),
  find: Schema.NonEmptyString,
  replace: Schema.String,
});

const Catcher = Schema.Union([
  Schema.Struct({ test: Schema.NonEmptyString, title: Schema.NonEmptyString }),
  Schema.Struct({ typecheck: Schema.NonEmptyString }),
]);
export type Catcher = typeof Catcher.Type;

const Catalog = Schema.Array(
  Schema.Struct({
    id: Schema.NonEmptyString,
    file: Schema.NonEmptyString,
    find: Schema.NonEmptyString,
    replace: Schema.String,
    also: Schema.optionalKey(Schema.Array(Edit)),
    catcher: Catcher,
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
    catcher,
  }));

const catcherPath = (catcher: Catcher): string =>
  "test" in catcher ? catcher.test : catcher.typecheck;

export const describeCatcher = (catcher: Catcher): string =>
  "test" in catcher
    ? `${catcher.test} -t "${catcher.title}"`
    : `typecheck errors in ${catcher.typecheck}`;

export type Verdict =
  | { readonly kind: "passed" }
  | { readonly kind: "failed"; readonly detail: string }
  | { readonly kind: "empty" }
  | { readonly kind: "broken"; readonly detail: string };

export interface Workspace {
  readonly changes: () => Promise<
    ReadonlyArray<{ readonly status: string; readonly path: string }>
  >;
  readonly read: (file: string) => string | undefined;
  readonly exists: (path: string) => boolean;
  readonly write: (file: string, text: string) => void;
  readonly run: (catcher: Catcher) => Promise<Verdict>;
  readonly log: (line: string) => void;
  readonly now: () => number;
}

export type Outcome = "caught" | "survived" | "error";

export type Report =
  | { readonly kind: "dirty"; readonly files: ReadonlyArray<string> }
  | { readonly kind: "stale"; readonly problems: ReadonlyArray<string> }
  | { readonly kind: "checked"; readonly mutants: number }
  | {
      readonly kind: "baseline";
      readonly failures: ReadonlyArray<{ readonly catcher: string; readonly verdict: Verdict }>;
    }
  | {
      readonly kind: "ran";
      readonly results: ReadonlyArray<{ readonly mutant: Mutant; readonly outcome: Outcome }>;
    };

const occurrences = (text: string, find: string): number => text.split(find).length - 1;

const firstLine = (text: string): string => text.split("\n")[0] ?? "";

interface Plan {
  readonly originals: ReadonlyMap<string, string>;
  readonly mutated: ReadonlyMap<string, string>;
}

type Files = Pick<Workspace, "read" | "exists">;

const plan = (
  mutant: Mutant,
  { read, exists }: Files,
): { readonly plan?: Plan; readonly problems: ReadonlyArray<string> } => {
  const originals = new Map<string, string>();
  const mutated = new Map<string, string>();
  const problems: string[] = [];
  for (const { file, find, replace } of mutant.edits) {
    const original = originals.get(file) ?? read(file);
    if (original === undefined) {
      problems.push(`${mutant.id}: ${file} does not exist`);
      continue;
    }
    originals.set(file, original);
    const current = mutated.get(file) ?? original;
    const found = occurrences(original, find);
    if (found !== 1 || occurrences(current, find) !== 1)
      problems.push(
        `${mutant.id}: find matches ${found} times in ${file}, not once: ${JSON.stringify(firstLine(find))}`,
      );
    else if (find === replace) problems.push(`${mutant.id}: replace equals find in ${file}`);
    else {
      const at = current.indexOf(find);
      mutated.set(file, current.slice(0, at) + replace + current.slice(at + find.length));
    }
  }
  if (!exists(catcherPath(mutant.catcher)))
    problems.push(`${mutant.id}: the catcher's ${catcherPath(mutant.catcher)} does not exist`);
  return problems.length > 0 ? { problems } : { plan: { originals, mutated }, problems };
};

const plans = (mutants: ReadonlyArray<Mutant>, files: Files) => {
  const ids = new Set<string>();
  const problems: string[] = [];
  const planned: { readonly mutant: Mutant; readonly plan: Plan }[] = [];
  for (const mutant of mutants) {
    if (ids.has(mutant.id)) problems.push(`${mutant.id}: two mutants have this id`);
    ids.add(mutant.id);
    const result = plan(mutant, files);
    problems.push(...result.problems);
    if (result.plan !== undefined) planned.push({ mutant, plan: result.plan });
  }
  return { planned, problems };
};

export const check = (mutants: ReadonlyArray<Mutant>, files: Files): Report => {
  const { problems } = plans(mutants, files);
  return problems.length > 0
    ? { kind: "stale", problems }
    : { kind: "checked", mutants: mutants.length };
};

const outcomeOf = (verdict: Verdict): Outcome =>
  verdict.kind === "failed" ? "caught" : verdict.kind === "passed" ? "survived" : "error";

const detailOf = (verdict: Verdict): string =>
  verdict.kind === "failed" || verdict.kind === "broken"
    ? verdict.detail
    : verdict.kind === "empty"
      ? "the title pattern matched no test"
      : "every test passed";

export const run = async (
  mutants: ReadonlyArray<Mutant>,
  workspace: Workspace,
): Promise<Report> => {
  const changes = await workspace.changes();
  if (changes.length > 0)
    return { kind: "dirty", files: changes.map(({ status, path }) => `${status} ${path}`) };
  const { planned, problems } = plans(mutants, workspace);
  if (problems.length > 0) return { kind: "stale", problems };

  const catchers = new Map(mutants.map(({ catcher }) => [describeCatcher(catcher), catcher]));
  const failures: { readonly catcher: string; readonly verdict: Verdict }[] = [];
  for (const [label, catcher] of catchers) {
    const verdict = await workspace.run(catcher);
    if (verdict.kind !== "passed") failures.push({ catcher: label, verdict });
  }
  workspace.log(`baseline: ${catchers.size - failures.length} of ${catchers.size} catchers pass`);
  if (failures.length > 0) return { kind: "baseline", failures };

  const results: { readonly mutant: Mutant; readonly outcome: Outcome }[] = [];
  let area: { readonly name: string; readonly start: number } | undefined;
  const closeArea = () => {
    if (area === undefined) return;
    const { name, start } = area;
    const ofArea = results.filter(({ mutant }) => mutant.area === name);
    const count = (outcome: Outcome) =>
      ofArea.filter((result) => result.outcome === outcome).length;
    const seconds = ((workspace.now() - start) / 1000).toFixed(1);
    workspace.log(
      `${name}: ${ofArea.length} mutants, ${count("caught")} caught, ${count("survived")} survived, ${count("error")} errors, ${seconds}s`,
    );
  };
  for (const { mutant, plan } of planned) {
    if (area?.name !== mutant.area) {
      closeArea();
      area = { name: mutant.area, start: workspace.now() };
    }
    let verdict: Verdict;
    try {
      for (const [file, text] of plan.mutated) workspace.write(file, text);
      verdict = await workspace.run(mutant.catcher);
    } finally {
      for (const [file, text] of plan.originals) workspace.write(file, text);
    }
    const outcome = outcomeOf(verdict);
    results.push({ mutant, outcome });
    workspace.log(
      `${outcome.padEnd(9)}${mutant.id}  (${firstLine(detailOf(verdict)).slice(0, 160)})`,
    );
  }
  closeArea();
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
