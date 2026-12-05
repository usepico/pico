const homeTest = "packages/protocol/src/home.test.ts";
const order = "is the given directory, else PICO_HOME, else ~/.pico-next, each made absolute";

export default [
  {
    id: "the given home is ignored",
    file: "packages/protocol/src/home.ts",
    find: "    if (Option.isSome(given)) return path.resolve(given.value);\n",
    replace: "",
    catcher: { test: homeTest, title: order },
  },
  {
    id: "PICO_HOME is ignored",
    file: "packages/protocol/src/home.ts",
    find: "    if (Option.isSome(env)) return path.resolve(env.value);\n",
    replace: "",
    catcher: { test: homeTest, title: order },
  },
  {
    id: "the default home is the old pico's",
    file: "packages/protocol/src/home.ts",
    find: '".pico-next"',
    replace: '".pico"',
    catcher: { test: homeTest, title: order },
  },
  {
    id: "a relative PICO_HOME stays relative",
    file: "packages/protocol/src/home.ts",
    find: "return path.resolve(env.value);",
    replace: "return env.value;",
    catcher: { test: homeTest, title: order },
  },
];
