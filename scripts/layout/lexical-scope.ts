import {
  getBindingIdentifiers,
  isDeclaration,
  isFunction,
  type Node,
  type TraversalAncestors,
} from "@babel/types";

const binds = (node: Node | null | undefined, name: string): boolean =>
  node != null && Object.hasOwn(getBindingIdentifiers(node, false, true), name);

const declares = (statements: ReadonlyArray<Node>, name: string): boolean =>
  statements.some((statement) => isDeclaration(statement) && binds(statement, name));

const bindsInside = (scope: Node, name: string): boolean => {
  if (isFunction(scope)) return scope.params.some((param) => binds(param, name));
  switch (scope.type) {
    case "BlockStatement":
    case "StaticBlock":
      return declares(scope.body, name);
    case "SwitchStatement":
      return scope.cases.some(({ consequent }) => declares(consequent, name));
    case "CatchClause":
      return binds(scope.param, name);
    case "ForStatement":
      return scope.init?.type === "VariableDeclaration" && binds(scope.init, name);
    case "ForInStatement":
    case "ForOfStatement":
      return scope.left.type === "VariableDeclaration" && binds(scope.left, name);
    default:
      return false;
  }
};

export const shadowed = (name: string, ancestors: TraversalAncestors): boolean =>
  ancestors.some(({ node }) => bindsInside(node, name));
// temp A
