export default [
  {
    id: "lexical scope: a parameter does not shadow",
    file: "scripts/lexical-scope.ts",
    find: "if (isFunction(scope)) return scope.params.some((param) => binds(param, name));",
    replace: "if (isFunction(scope)) return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a block declaration does not shadow",
    file: "scripts/lexical-scope.ts",
    find: "      return declares(scope.body, name);",
    replace: "      return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a static block is no scope",
    file: "scripts/lexical-scope.ts",
    find: '    case "StaticBlock":\n',
    replace: "",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a case declaration does not shadow",
    file: "scripts/lexical-scope.ts",
    find: "return scope.cases.some(({ consequent }) => declares(consequent, name));",
    replace: "return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a catch parameter does not shadow",
    file: "scripts/lexical-scope.ts",
    find: "return binds(scope.param, name);",
    replace: "return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a for declaration does not shadow",
    file: "scripts/lexical-scope.ts",
    find: 'return scope.init?.type === "VariableDeclaration" && binds(scope.init, name);',
    replace: "return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
  {
    id: "lexical scope: a for-of declaration does not shadow",
    file: "scripts/lexical-scope.ts",
    find: 'return scope.left.type === "VariableDeclaration" && binds(scope.left, name);',
    replace: "return false;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title:
        "passes a parameter or local that shadows an imported service's name, and fails the import beside it",
    },
  },
];
