import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { parse } from "@babel/parser";
import type {
  ArrowFunctionExpression,
  CallExpression,
  Comment,
  FunctionExpression,
  Node,
  Statement,
} from "@babel/types";

export interface TestFile {
  readonly path: string;
  readonly source: string;
}

export type Change =
  | {
      readonly kind: "unchanged" | "added" | "removed";
      readonly name: string;
      readonly file: string;
    }
  | {
      readonly kind: "moved" | "changed";
      readonly name: string;
      readonly from: string;
      readonly to: string;
    };

interface Found {
  readonly file: string;
  readonly name: string;
  readonly shape: string;
  readonly named: boolean;
}

const testFile = /\.test\.tsx?$/u;

const unshaped = new Set(["start", "end", "loc", "range", "extra", "trailingComments"]);
const commented = new Set(["leadingComments", "innerComments"]);
const directive = /^[\s*]*(@ts-(?:expect-error|ignore|nocheck|check))(?![\w-])/u;

const directivesIn = (comments: ReadonlyArray<Comment>): ReadonlyArray<string> | undefined => {
  const kept = comments.flatMap(({ value }) => directive.exec(value)?.[1] ?? []);
  return kept.length > 0 ? kept : undefined;
};

const shapeOf = (value: unknown): string =>
  JSON.stringify(value, (key, child: unknown) =>
    unshaped.has(key)
      ? undefined
      : commented.has(key) && Array.isArray(child)
        ? directivesIn(child)
        : child,
  );

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

const chainRoot = (node: Node): string | undefined =>
  node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression"
      ? chainRoot(node.object)
      : node.type === "CallExpression"
        ? chainRoot(node.callee)
        : node.type === "TaggedTemplateExpression"
          ? chainRoot(node.tag)
          : undefined;

const titleOf = (node: Node | undefined, source: string): string =>
  node === undefined
    ? ""
    : node.type === "StringLiteral"
      ? node.value
      : node.type === "TemplateLiteral" && node.expressions.length === 0
        ? (node.quasis[0]?.value.cooked ?? "")
        : source.slice(node.start ?? 0, node.end ?? 0);

interface Level {
  readonly titles: ReadonlyArray<string>;
  readonly shapes: ReadonlyArray<string>;
}

const isFunction = (node: Node): node is ArrowFunctionExpression | FunctionExpression =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";

const isTitle = (node: Node | undefined): boolean =>
  node?.type === "StringLiteral" || node?.type === "TemplateLiteral";

const testsIn = ({ path, source }: TestFile): ReadonlyArray<Found> => {
  const ast = parse(source, {
    sourceType: "module",
    plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  });
  const test = (node: CallExpression, at: Level, named: boolean): Found => ({
    file: path,
    name: [...at.titles, titleOf(node.arguments[0], source)].join(" > "),
    shape: shapeOf([...at.shapes, node]),
    named,
  });
  const inside = (node: CallExpression, at: Level): Level => ({
    titles: [...at.titles, titleOf(node.arguments[0], source)],
    shapes: [
      ...at.shapes,
      shapeOf([node.callee, node.arguments.filter((arg) => !isFunction(arg))]),
    ],
  });
  const bodies = (node: CallExpression, at: Level): ReadonlyArray<Found> =>
    node.arguments.flatMap((arg) =>
      isFunction(arg) && arg.body.type === "BlockStatement"
        ? arg.body.body.flatMap((statement) => level(statement, at))
        : visit(arg, at),
    );
  const level = (statement: Statement, at: Level): ReadonlyArray<Found> =>
    statement.type === "ExpressionStatement" && statement.expression.type === "CallExpression"
      ? call(statement.expression, at, true)
      : visit(statement, at);
  const call = (node: CallExpression, at: Level, atLevel: boolean): ReadonlyArray<Found> => {
    const root = chainRoot(node.callee);
    if (root === "it" || root === "test") return [test(node, at, true)];
    if (root === "describe") return bodies(node, inside(node, at));
    if (atLevel && isTitle(node.arguments[0]) && node.arguments.length >= 2) {
      const found = bodies(node, inside(node, at));
      return found.some(({ named }) => named) ? found : [test(node, at, false)];
    }
    return children(node, at);
  };
  const visit = (value: unknown, at: Level): ReadonlyArray<Found> =>
    Array.isArray(value)
      ? value.flatMap((child) => visit(child, at))
      : !isNode(value)
        ? []
        : value.type === "CallExpression"
          ? call(value, at, false)
          : children(value, at);
  const children = (node: Node, at: Level): ReadonlyArray<Found> =>
    Object.entries(node).flatMap(([key, child]) =>
      unshaped.has(key) || commented.has(key) ? [] : visit(child, at),
    );
  return ast.program.body.flatMap((statement) => level(statement, { titles: [], shapes: [] }));
};

const byName = (files: ReadonlyArray<TestFile>): Map<string, Found[]> => {
  const groups = new Map<string, Found[]>();
  for (const test of files.filter((file) => testFile.test(file.path)).flatMap(testsIn))
    groups.set(test.name, [...(groups.get(test.name) ?? []), test]);
  return groups;
};

const pair = (
  left: ReadonlyArray<Found>,
  right: Found[],
  match: (before: Found, after: Found) => boolean,
) => {
  const pairs: (readonly [Found, Found])[] = [];
  const rest = left.filter((test) => {
    const index = right.findIndex((other) => match(test, other));
    const other = right[index];
    if (other === undefined) return true;
    right.splice(index, 1);
    pairs.push([test, other]);
    return false;
  });
  return { pairs, rest };
};

export const compareTests = (
  before: ReadonlyArray<TestFile>,
  after: ReadonlyArray<TestFile>,
): ReadonlyArray<Change> => {
  const old = byName(before);
  const now = byName(after);
  const changes: Change[] = [];
  for (const name of new Set([...old.keys(), ...now.keys()])) {
    const right = [...(now.get(name) ?? [])];
    const same = pair(
      old.get(name) ?? [],
      right,
      (test, other) => other.shape === test.shape && other.file === test.file,
    );
    const moved = pair(same.rest, right, (test, other) => other.shape === test.shape);
    for (const [test] of same.pairs) changes.push({ kind: "unchanged", name, file: test.file });
    for (const [test, other] of moved.pairs)
      changes.push({ kind: "moved", name, from: test.file, to: other.file });
    for (const [index, test] of moved.rest.entries()) {
      const other = right[index];
      changes.push(
        other === undefined
          ? { kind: "removed", name, file: test.file }
          : { kind: "changed", name, from: test.file, to: other.file },
      );
    }
    for (const test of right.slice(moved.rest.length))
      changes.push({ kind: "added", name, file: test.file });
  }
  return changes;
};

export const exitCode = (changes: ReadonlyArray<Change>): 0 | 1 =>
  changes.some((change) => change.kind === "changed" || change.kind === "removed") ? 1 : 0;

const where = (change: Change): string =>
  "file" in change ? change.file : `${change.from} -> ${change.to}`;

export const render = (changes: ReadonlyArray<Change>): string =>
  (["moved", "unchanged", "changed", "added", "removed"] as const)
    .flatMap((kind) => {
      const ofKind = changes.filter((change) => change.kind === kind);
      const heading = `${kind.padEnd(10)}${ofKind.length}`;
      if (kind === "unchanged") return [heading];
      if (kind !== "moved")
        return [heading, ...ofKind.map((change) => `  ${change.name}  (${where(change)})`)];
      const pairs = Map.groupBy(ofKind, where);
      return [
        heading,
        ...[...pairs].map(([pair, moved]) => `  ${String(moved.length).padStart(4)}  ${pair}`),
      ];
    })
    .join("\n");

if (import.meta.main) {
  const [base, head, ...paths] = process.argv.slice(2);
  if (base === undefined || head === undefined) {
    console.error("usage: bun run split-proof <base-rev> <head-rev> [path...]");
    process.exit(2);
  }
  const root = dirname(import.meta.dirname);
  const git = (args: ReadonlyArray<string>): string => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
    if (result.status !== 0) {
      console.error(`split-proof: git ${args.join(" ")} failed: ${result.stderr.trim()}`);
      process.exit(2);
    }
    return result.stdout;
  };
  const filesAt = (rev: string): ReadonlyArray<TestFile> =>
    git(["ls-tree", "-r", "-z", "--name-only", rev, "--", ...paths])
      .split("\0")
      .filter((path) => testFile.test(path))
      .map((path) => ({ path, source: git(["show", `${rev}:${path}`]) }));
  const changes = compareTests(filesAt(base), filesAt(head));
  console.log(`split-proof ${base} -> ${head}${paths.length > 0 ? ` (${paths.join(" ")})` : ""}`);
  console.log(render(changes));
  process.exit(exitCode(changes));
}
