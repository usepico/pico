import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const CatalogCatcher = Schema.Union([
  Schema.Struct({ test: Schema.NonEmptyString, title: Schema.NonEmptyString }),
  Schema.Struct({
    typecheck: Schema.NonEmptyString,
    line: Schema.optionalKey(
      Schema.Union([Schema.NonEmptyString, Schema.NonEmptyArray(Schema.NonEmptyString)]),
    ),
  }),
]);

export type Catcher =
  | { readonly test: string; readonly title: string }
  | { readonly typecheck: string; readonly lines: ReadonlyArray<string> };

export const fromCatalog = (catcher: typeof CatalogCatcher.Type): Catcher =>
  "test" in catcher
    ? catcher
    : {
        typecheck: catcher.typecheck,
        lines:
          catcher.line === undefined
            ? []
            : typeof catcher.line === "string"
              ? [catcher.line]
              : catcher.line,
      };

export const describeCatcher = (catcher: Catcher): string =>
  "test" in catcher
    ? `${catcher.test} -t "${catcher.title}"`
    : catcher.lines.length === 0
      ? `typecheck errors under ${catcher.typecheck}`
      : `typecheck errors in ${catcher.typecheck} on ${catcher.lines.map((line) => JSON.stringify(line)).join(", ")}`;

export const baselineKey = (catcher: Catcher): string =>
  "test" in catcher ? describeCatcher(catcher) : "the typecheck";

export type Verdict =
  | { readonly kind: "passed" }
  | { readonly kind: "failed"; readonly detail: string }
  | { readonly kind: "empty" }
  | { readonly kind: "broken"; readonly detail: string };

export interface Files {
  readonly read: (file: string) => string | undefined;
  readonly exists: (path: string) => boolean;
}

const linesHolding = (text: string, pin: string): ReadonlyArray<number> =>
  text.split("\n").flatMap((line, index) => (line.includes(pin) ? [index + 1] : []));

export const catcherProblems = (
  catcher: Catcher,
  { read, exists }: Files,
): ReadonlyArray<string> => {
  const path = "test" in catcher ? catcher.test : catcher.typecheck;
  if (!exists(path)) return [`the catcher's ${path} does not exist`];
  if ("test" in catcher) return [];
  const text = read(path);
  if (catcher.lines.length === 0)
    return text === undefined
      ? []
      : [`the catcher's ${path} is a file, so the catcher pins the lines it stands for`];
  if (text === undefined) return [`the catcher's ${path} is not a file, so it has no lines`];
  return catcher.lines.flatMap((pin) => {
    const count = linesHolding(text, pin).length;
    return count === 1
      ? []
      : [`the catcher's line ${JSON.stringify(pin)} matches ${count} lines of ${path}, not one`];
  });
};

const tail = (output: string): string => output.trim().slice(-300);

const VitestReport = Schema.Struct({
  numPassedTests: Schema.Int,
  testResults: Schema.Array(
    Schema.Struct({
      message: Schema.optionalKey(Schema.String),
      assertionResults: Schema.Array(
        Schema.Struct({
          fullName: Schema.String,
          status: Schema.String,
          failureMessages: Schema.Array(Schema.String),
        }),
      ),
    }),
  ),
});
const decodeVitestReport = Schema.decodeUnknownOption(Schema.fromJsonString(VitestReport));

export const vitestVerdict = (run: {
  readonly code: number;
  readonly json: string | undefined;
  readonly output: string;
}): Verdict => {
  if (run.json === undefined) return { kind: "broken", detail: tail(run.output) };
  const decoded = decodeVitestReport(run.json);
  if (Option.isNone(decoded))
    return { kind: "broken", detail: `vitest wrote no readable report: ${tail(run.output)}` };
  const report = decoded.value;
  const failed = report.testResults.flatMap((file) =>
    file.assertionResults.filter((test) => test.status === "failed"),
  );
  const [first] = failed;
  if (first !== undefined)
    return {
      kind: "failed",
      detail: `${failed.length} failed: ${first.fullName}: ${first.failureMessages[0] ?? ""}`,
    };
  if (run.code !== 0) {
    const message = report.testResults.find((file) => (file.message ?? "") !== "")?.message;
    return {
      kind: "broken",
      detail: `vitest exited ${run.code} with no failed test: ${message ?? run.output.match(/^\s*\w*Error: .*$/mu)?.[0].trim() ?? tail(run.output)}`,
    };
  }
  return report.numPassedTests === 0 ? { kind: "empty" } : { kind: "passed" };
};

const typecheckError = /^(.+?)\((\d+),\d+\): (error TS\d+: .*)$/gmu;

export const typecheckVerdict = (
  catcher: { readonly typecheck: string; readonly lines: ReadonlyArray<string> },
  run: { readonly code: number; readonly output: string },
  read: Files["read"],
): Verdict => {
  const errors = [...run.output.matchAll(typecheckError)].map(
    ([, file = "", line, message = ""]) => ({
      file,
      line: Number(line),
      message,
    }),
  );
  const path = catcher.typecheck;
  if (catcher.lines.length === 0) {
    const inside = errors.filter(({ file }) => file === path || file.startsWith(`${path}/`));
    const [first] = inside;
    if (first !== undefined)
      return {
        kind: "failed",
        detail: `${inside.length} errors under ${path}: ${first.file}:${first.line}: ${first.message}`,
      };
  } else {
    const text = read(path) ?? "";
    const hits = catcher.lines.map((pin) => {
      const [line] = linesHolding(text, pin);
      return errors.find((error) => error.file === path && error.line === line);
    });
    const [first] = hits;
    if (first !== undefined && hits.every((hit) => hit !== undefined))
      return { kind: "failed", detail: `${path}:${first.line}: ${first.message}` };
  }
  if (run.code === 0) return { kind: "passed" };
  const [first] = errors;
  return {
    kind: "broken",
    detail: `the typecheck failed without ${describeCatcher(catcher)}: ${first === undefined ? tail(run.output) : `${first.file}:${first.line}: ${first.message}`}`,
  };
};
