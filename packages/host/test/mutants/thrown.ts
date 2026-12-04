const thrown = "packages/host/src/thrown.test.ts";
const textless = "turns off a plugin that throws a value with no text form";

export default [
  {
    id: "a thrown value that cannot become text crashes the boot",
    file: "packages/host/src/thrown.ts",
    find: "  try {\n    return describe(thrown);\n  } catch {\n    return unreadable;\n  }\n",
    replace: "  return describe(thrown);\n",
    catcher: { test: thrown, title: textless },
  },
  {
    id: "an Error whose message is not text crashes the boot",
    file: "packages/host/src/thrown.ts",
    find: "String(thrown instanceof Error ? thrown.message : thrown)",
    replace: "thrown instanceof Error ? thrown.message : String(thrown)",
    catcher: { test: thrown, title: textless },
  },
];
