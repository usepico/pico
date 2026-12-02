import { parse } from "@babel/parser";
import { type Node, traverseFast } from "@babel/types";

export type Reach = { readonly specifier: string; readonly line: number };

const staticString = (node: Node): string | undefined =>
  node.type === "StringLiteral"
    ? node.value
    : node.type === "TemplateLiteral" && node.expressions.length === 0
      ? (node.quasis[0]?.value.cooked ?? undefined)
      : undefined;

// Bun also loads modules through require, module.require and import.meta.require in ES modules.
const isLoader = (callee: Node): boolean =>
  (callee.type === "Identifier" && callee.name === "require") ||
  (callee.type === "MemberExpression" &&
    (callee.computed
      ? staticString(callee.property)
      : callee.property.type === "Identifier"
        ? callee.property.name
        : undefined) === "require" &&
    ((callee.object.type === "Identifier" && callee.object.name === "module") ||
      (callee.object.type === "MetaProperty" && callee.object.meta.name === "import")));

export const reaches = (source: string, tsx: boolean): ReadonlyArray<Reach> => {
  const found: Reach[] = [];
  const reach = (node: Node, specifier: string | undefined) => {
    if (specifier !== undefined) found.push({ specifier, line: node.loc?.start.line ?? 1 });
  };
  const ast = parse(source, {
    sourceType: "module",
    createImportExpressions: true,
    plugins: tsx ? ["typescript", "jsx"] : ["typescript"],
  });
  traverseFast(ast.program, (node) => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
        reach(node, node.source.value);
        break;
      case "ExportNamedDeclaration":
        reach(node, node.source?.value);
        break;
      case "ImportExpression":
        reach(node, staticString(node.source));
        break;
      case "TSImportType":
        reach(node, node.argument.value);
        break;
      case "TSExternalModuleReference":
        reach(node, node.expression.value);
        break;
      case "CallExpression":
        if (isLoader(node.callee) && node.arguments[0] !== undefined)
          reach(node, staticString(node.arguments[0]));
        break;
    }
  });
  return found;
};
