import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { parse } from "@babel/parser";
import type {
  ArrowFunctionExpression,
  CallExpression,
  Comment,
  Expression,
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
        : typeof child === "bigint"
          ? `${child}n`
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

interface Part {
  readonly titles: ReadonlyArray<string>;
  readonly shapes: ReadonlyArray<string>;
  readonly named: boolean;
}

interface Visited {
  readonly role: "test" | "level" | "other";
  readonly parts: ReadonlyArray<Part>;
}

const isFunction = (node: Node): node is ArrowFunctionExpression | FunctionExpression =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";

const isTitle = (node: Node | undefined): boolean =>
  node?.type === "StringLiteral" || node?.type === "TemplateLiteral";

const hole = "(test)";

const within = (
  titles: ReadonlyArray<string>,
  around: unknown,
  parts: ReadonlyArray<Part>,
): ReadonlyArray<Part> => {
  if (parts.length === 0) return parts;
  const shape = shapeOf(around);
  return parts.map(({ named, ...part }) => ({
    titles: [...titles, ...part.titles],
    shapes: [shape, ...part.shapes],
    named,
  }));
};

const testsIn = ({ path, source }: TestFile): ReadonlyArray<Found> => {
  const ast = parse(source, {
    sourceType: "module",
    plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  });
  const test = (node: CallExpression, named: boolean): Visited => ({
    role: "test",
    parts: [{ titles: [titleOf(node.arguments[0], source)], shapes: [shapeOf(node)], named }],
  });
  const levelOf = (node: CallExpression): ReadonlyArray<Part> =>
    within(
      [titleOf(node.arguments[0], source)],
      [node.callee, node.arguments.map((arg) => (isFunction(arg) ? { ...arg, body: hole } : arg))],
      node.arguments.flatMap((arg) =>
        isFunction(arg)
          ? body(arg.body.type === "BlockStatement" ? arg.body.body : [arg.body], false)
          : visit(arg),
      ),
    );
  const call = (node: CallExpression, atLevel: boolean): Visited => {
    const root = chainRoot(node.callee);
    if (root === "it" || root === "test") return test(node, true);
    if (root === "describe") return { role: "level", parts: levelOf(node) };
    if (atLevel && isTitle(node.arguments[0]) && node.arguments.length >= 2) {
      const parts = levelOf(node);
      return parts.some(({ named }) => named) ? { role: "level", parts } : test(node, false);
    }
    return { role: "other", parts: children(node) };
  };
  const statement = (item: Statement | Expression): Visited => {
    const expression = item.type === "ExpressionStatement" ? item.expression : item;
    return expression.type === "CallExpression"
      ? call(expression, true)
      : { role: "other", parts: visit(item) };
  };
  const body = (
    items: ReadonlyArray<Statement | Expression>,
    module: boolean,
  ): ReadonlyArray<Part> => {
    const visited = items.map((item) => ({ item, ...statement(item) }));
    const setup = visited.flatMap(({ item, role, parts }) =>
      role === "other" && (item.type.endsWith("Declaration") ? !module : parts.length === 0)
        ? [item]
        : [],
    );
    return within(
      [],
      setup,
      visited.flatMap(({ parts }) => parts),
    );
  };
  const visit = (value: unknown): ReadonlyArray<Part> =>
    !isNode(value)
      ? []
      : value.type === "CallExpression"
        ? call(value, false).parts
        : children(value);
  const children = (node: Node): ReadonlyArray<Part> =>
    Object.entries(node).flatMap(([key, child]: [string, unknown]) =>
      unshaped.has(key) || commented.has(key)
        ? []
        : Array.isArray(child)
          ? child.flatMap((item: unknown, index) =>
              within([], { ...node, [key]: child.with(index, hole) }, visit(item)),
            )
          : within([], { ...node, [key]: hole }, visit(child)),
    );
  return body(ast.program.body, true).map(({ titles, shapes }) => ({
    file: path,
    name: titles.join(" > "),
    shape: shapes.join("\n"),
  }));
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
