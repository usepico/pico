import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const declarationFile = ".shipyard/tests.toml";
export const suiteCommand = "test:all";

// The shapes of shipyard's declaration format that this check reads; shipyard's parser validates
// the rest of the file.
type PathRule =
  | { readonly type: "and"; readonly rules: ReadonlyArray<PathRule> }
  | { readonly type: "or"; readonly rules: ReadonlyArray<PathRule> }
  | { readonly type: "not"; readonly rule: PathRule }
  | { readonly type: "glob"; readonly pattern: string };

const PathRule: Schema.Codec<PathRule> = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("and"),
    rules: Schema.Array(Schema.suspend(() => PathRule)),
  }),
  Schema.Struct({
    type: Schema.Literal("or"),
    rules: Schema.Array(Schema.suspend(() => PathRule)),
  }),
  Schema.Struct({ type: Schema.Literal("not"), rule: Schema.suspend(() => PathRule) }),
  Schema.Struct({ type: Schema.Literal("glob"), pattern: Schema.String }),
]);

const Declaration = Schema.Struct({
  components: Schema.Record(
    Schema.String,
    Schema.Union([Schema.Array(Schema.String), PathRule]),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  tests: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
});
export type Declaration = typeof Declaration.Type;
const decodeDeclaration = Schema.decodeUnknownSync(Declaration);

export const readDeclaration = (root: string): Declaration =>
  decodeDeclaration(Bun.TOML.parse(readFileSync(join(root, declarationFile), "utf8")));

type Entry = {
  readonly command: string;
  readonly args: readonly string[];
  readonly component: string;
};

// A [tests] entry splits on whitespace: the command name, then its arguments, as shipyard reads it.
const entries = (declaration: Declaration): readonly Entry[] =>
  Object.entries(declaration.tests).flatMap(([component, list]) =>
    list.flatMap((entry) => {
      const [command, ...args] = entry.split(/\s+/u).filter((word) => word !== "");
      return command === undefined ? [] : [{ command, args, component }];
    }),
  );

const mediumEntries = (declaration: Declaration): readonly Entry[] =>
  entries(declaration).filter((entry) => entry.component !== "*" && entry.command === suiteCommand);

type ComponentRule = Declaration["components"][string];
const isGlobList = (rule: ComponentRule): rule is ReadonlyArray<string> => Array.isArray(rule);

const globsOf = (rule: ComponentRule): readonly string[] => {
  if (isGlobList(rule)) return rule;
  switch (rule.type) {
    case "and":
    case "or":
      return rule.rules.flatMap(globsOf);
    case "not":
      return globsOf(rule.rule);
    case "glob":
      return [rule.pattern];
  }
};

export const testFile = /\.test\.tsx?$/u;
export const largeFile = /\.large\.test\.tsx?$/u;

export const checkDeclaration = (
  files: readonly string[],
  declaration: Declaration,
): { readonly problems: readonly string[]; readonly medium: ReadonlySet<string> } => {
  const problems: string[] = [];
  const known = new Set(files);
  const medium = new Map<string, string[]>();
  for (const entry of mediumEntries(declaration)) {
    for (const test of entry.args) {
      medium.set(test, [...(medium.get(test) ?? []), entry.component]);
      if (!known.has(test) || !testFile.test(test))
        problems.push(
          `${declarationFile}: medium test ${test} of component ${entry.component} is not a test file in the repo`,
        );
      else if (largeFile.test(test))
        problems.push(
          `${declarationFile}: ${test} of component ${entry.component} is large, so it cannot be medium too`,
        );
    }
  }
  for (const [test, components] of medium)
    if (components.length > 1)
      problems.push(
        `${declarationFile}: ${test} is selected by ${components.length} components (${components.join(", ")}); a medium test belongs to one`,
      );
  for (const [component, rule] of Object.entries(declaration.components)) {
    for (const pattern of globsOf(rule)) {
      const glob = new Bun.Glob(pattern);
      if (!files.some((path) => glob.match(path)))
        problems.push(
          `${declarationFile}: glob ${pattern} of component ${component} matches no file`,
        );
    }
  }

  return { problems, medium: new Set(medium.keys()) };
};
